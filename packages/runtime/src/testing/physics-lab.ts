import { createActor, createDefaultSceneSettings, type PhysicsWorldKind, type SerializedActor, type SerializedComponent, type Vec3 } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "../driver";
import type { ScriptContext } from "../script-context-types";
import type { CompiledScript } from "../script-host";

// A Scene of bodies on the native engines, driven by the calls the physics nodes compile to.

export const WORLDS = ["3d", "2d"] as const;
export const box = (kind: PhysicsWorldKind, x: number, y = x, z = x) =>
  kind === "3d" ? { kind: "box", halfExtents: { x, y, z } } : { kind: "box2d", halfExtents: { x, y } };
export const ball = (kind: PhysicsWorldKind, radius: number) => ({ kind: kind === "3d" ? "sphere" : "circle", radius });

/** An actor of the class "Body" with a Dynamic Rigid Body ("body") and a Collider for each shape ("collider0", …). */
export function body(
  id: string,
  [x, y, z = 0]: readonly [number, number, number?],
  shapes: object | readonly object[],
  rigidBody: Record<string, unknown> = {},
  collider: Record<string, unknown> = {},
  extra: Partial<SerializedActor> = {},
): SerializedActor {
  return createActor(id, id, {
    classId: "Body",
    transform: { position: [x, y, z], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", ...rigidBody } },
      ...[shapes].flat().map((shape, index) => ({ id: `collider${index}`, classId: "ColliderComponent", properties: { shape, ...collider } })),
    ] as SerializedComponent[],
    ...extra,
  });
}

/** What the tests keep for the scripts of their Scene. */
interface LabHooks { event(event: string, self: string, collider: string, other: string): void; run(ctx: ScriptContext): void }
const hooks = globalThis as unknown as { __physicsLab: LabHooks };

/** Whether the engine itself has put the body to sleep, which the backends tell nobody. */
function bodyAsleep(backend: unknown, bodyId: string): boolean {
  const { havok, bodies } = backend as {
    havok?: { HP_Body_GetActivationState(body: unknown): [unknown, unknown]; ActivationState: { INACTIVE: unknown } };
    bodies: ReadonlyMap<string, { hpBodyId?: unknown; body?: { isSleeping(): boolean } }>;
  };
  const record = bodies.get(bodyId)!;
  return havok ? havok.HP_Body_GetActivationState(record.hpBodyId)[1] === havok.ActivationState.INACTIVE : record.body!.isSleeping();
}

const EVENTS = { Begin: "onBeginOverlap", End: "onEndOverlap", Hit: "onHit" } as const;
const COLLIDERS = [0, 1, 2, 3];

/** Plays the actors. `events()` has every Hit and overlap event since it was last asked, as "Begin zone.collider0 hero", with its count. */
export async function physicsLab(kind: PhysicsWorldKind, actors: readonly SerializedActor[], options: { fps?: number; gravity?: [number, number, number]; maxSteps?: number; onCommand?: (command: CommandMessage) => void } = {}) {
  const fps = options.fps ?? 60, diagnostics: string[] = [];
  const calls: ((ctx: ScriptContext) => void)[] = [];
  let seen: string[] = [], heard: ((event: string) => void) | undefined;
  hooks.__physicsLab = {
    event: (event, self, collider, other) => {
      const text = `${event} ${self}.${collider} ${other}`;
      seen.push(text);
      heard?.(text);
    },
    run: (ctx) => { for (const call of calls.splice(0)) call(ctx); },
  };
  const runtime = createInProcessRuntime({
    seed: 1, physicsWorld: kind, playSceneGuid: "lab",
    onCommand: (command) => { if (command.type === "diagnostic") diagnostics.push(command.message); options.onCommand?.(command); },
    playScene: {
      name: "Lab", viewportMode: kind, folders: [], actors: [...actors, createActor("lab", "lab", { classId: "Lab" })],
      settings: { ...createDefaultSceneSettings(kind), physicsWorld: kind, ...(options.gravity ? { gravity: options.gravity } : {}) },
    },
  });
  const handlers = Object.entries(EVENTS).flatMap(([name, event]) => COLLIDERS.map((index) => ({ name: `${name}${index}`, event, componentId: `collider${index}`, title: name })));
  const scripts: CompiledScript[] = [
    { assetGuid: "body-asset", classId: "Body", parentClassId: "Actor", anchors: [], entryPoints: handlers.map(({ name, event, componentId }) => ({ name, event, componentId, isAsync: false })),
      source: handlers.map(({ name, componentId, title }) => `export function ${name}(ctx) { globalThis.__physicsLab.event("${title}", ctx.self.guid, "${componentId}", (ctx.args.otherActor ?? ctx.args.instigator).guid); }`).join("\n") },
    { assetGuid: "lab-asset", classId: "Lab", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }], source: "export function onTick(ctx) { globalThis.__physicsLab.run(ctx); }" },
  ];
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  await runtime.loadPhysics();
  runtime.start();
  const run = (seconds: number) => { for (let frame = Math.round(seconds * fps); frame > 0; frame--) runtime.frame(1 / fps); };
  return {
    runtime, diagnostics, run,
    actor: (id: string) => runtime.getWorld().findActor(id)!,
    /** Runs `call` as a script in Event Tick of the next frame, and returns what it returns. */
    script<T>(call: (ctx: ScriptContext) => T): T {
      let result!: T;
      calls.push((ctx) => { result = call(ctx); });
      runtime.frame(1 / fps);
      return result;
    },
    /** Where the last physics step left the body. */
    at: (id: string): Vec3 => runtime.getPhysicsSync()!.getBackend().getBodyTransform(`body:${id}`)!.position,
    asleep: (id: string) => bodyAsleep(runtime.getPhysicsSync()!.getBackend(), `body:${id}`),
    velocity: (id: string) => runtime.getPhysicsSync()!.actorBodyVelocity(id)!,
    /** Calls `listener` from within each event, as its script would act there. */
    onEvent(listener: (event: string) => void): void { heard = listener; },
    events(): Record<string, number> {
      const counts: Record<string, number> = {};
      for (const event of seen) counts[event] = (counts[event] ?? 0) + 1;
      seen = [];
      return counts;
    },
    stop: () => runtime.stop(),
  };
}
