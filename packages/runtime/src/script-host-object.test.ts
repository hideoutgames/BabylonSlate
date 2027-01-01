import { describe, expect, it } from "vitest";
import { parseAreaRectLightProperties, parseMirrorProperties, parsePortalProperties } from "@haptic/core";
import {
  Actor,
  ActorComponent,
} from "@haptic/object-model";
import { ScriptHost, type ScriptHostServices } from "./script-host";

function stubServices(
  extras: Partial<ScriptHostServices> = {},
): ScriptHostServices {
  return {
    log: () => {},
    print: () => {},
    destroyActor: () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {},
    reportError: () => {},
    ...extras,
  };
}

describe("ScriptHost Object receivers", () => {
  it("warns that Set Connected Actor got a destroyed actor, and keeps the connection", () => {
    const mistakes: string[] = [];
    const ctx = new ScriptHost(stubServices({ reportCodeMistake: ({ severity, message }) => mistakes.push(`${severity}: ${message}`) }))
      .createContext(new Actor({ classId: "Hero" }), 0, 0);
    const joint = new ActorComponent({ classId: "PhysicsConstraintComponent" });
    const door = new Actor({ classId: "Actor", guid: "door" });
    const connect = (actor: Actor | null) => ctx.callComponentFunction(joint, "setConstraintTarget", { actor });
    connect(door);
    door.destroyed = true;
    connect(door);
    expect(joint.getVariable("targetActorId")).toBe("door");
    expect(mistakes).toEqual([expect.stringMatching(/^warning: Set Connected Actor got a destroyed actor/)]);
    connect(null);
    expect(joint.getVariable("targetActorId")).toBe("");
    expect(mistakes).toHaveLength(1);
  });

  it("still moves an Actor through the narrowed transform API", () => {
    const actor = new Actor({ classId: "Hero" });
    const ctx = new ScriptHost(stubServices()).createContext(actor, 0, 0);
    ctx.setActorLocation(actor, { x: 4, y: 5, z: 6 });
    expect(actor.transform.position).toEqual({ x: 4, y: 5, z: 6 });
    ctx.setActorRotation(actor, { pitch: 0, yaw: 90, roll: 0 });
    expect(actor.transform.rotation.w).not.toBe(1);
    ctx.setActorScale(actor, { x: 2, y: 2, z: 2 });
    expect(actor.transform.scale).toEqual({ x: 2, y: 2, z: 2 });
    expect(ctx.getComponent(actor, "MeshComponent")).toBeNull();
  });

  it("does nothing for an empty actor reference instead of acting on the running actor", () => {
    const self = new Actor({ classId: "Hero" });
    const mesh = new ActorComponent({ classId: "MeshComponent" });
    self.attachComponent(mesh);
    const effects: string[] = [];
    const record = (name: string) => () => {
      effects.push(name);
    };
    const ctx = new ScriptHost(stubServices({
      destroyActor: record("destroyActor"),
      teleportActor: record("teleportActor"),
      attachToBone: () => {
        effects.push("attachToBone");
        return true;
      },
      addComponent: () => {
        effects.push("addComponent");
        return null;
      },
      addImpulse: record("addImpulse"),
      moveCharacter: record("moveCharacter"),
      setParticlePlaying: record("setParticlePlaying"),
      moveTo: () => {
        effects.push("moveTo");
        return 0;
      },
      stopMovement: record("stopMovement"),
    })).createContext(self, 0, 0);
    const vec = { x: 9, y: 9, z: 9 };

    for (const empty of [null, undefined]) {
      ctx.destroyActor(empty);
      ctx.setActorLocation(empty, vec);
      ctx.addActorWorldOffset(empty, vec);
      ctx.setActorRotation(empty, { pitch: 0, yaw: 90, roll: 0 });
      ctx.setActorScale(empty, vec);
      ctx.setActorTransform(empty, { position: vec });
      ctx.attachToBone(empty, new Actor({ classId: "Rig" }), "hand");
      ctx.addComponent(empty, "MeshComponent");
      ctx.addImpulse(empty, vec, 1);
      ctx.moveCharacter(empty, vec, 0);
      ctx.moveTo(empty, vec);
      ctx.stopMovement(empty);
      expect(ctx.getComponent(empty, "MeshComponent")).toBeNull();
    }

    expect(effects).toEqual([]);
    expect(self.transform.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(self.transform.scale).toEqual({ x: 1, y: 1, z: 1 });

    // The same calls with the actor itself still act.
    expect(ctx.getComponent(self, "MeshComponent")).toBe(mesh);
    ctx.destroyActor(self);
    ctx.setActorLocation(self, vec);
    expect(effects).toEqual(["destroyActor", "teleportActor"]);
    expect(self.transform.position).toEqual(vec);
  });

  it("sets Anim Graph variables only on the wired AnimationGraphComponent", () => {
    const actor = new Actor({ classId: "Hero" });
    const first = new ActorComponent({ classId: "AnimationGraphComponent" });
    const second = new ActorComponent({ classId: "AnimationGraphComponent" });
    actor.attachComponent(first);
    actor.attachComponent(second);
    first.setVariable("$flag", "a");
    second.setVariable("$flag", "b");
    const ctx = new ScriptHost(stubServices()).createContext(actor, 0, 0);
    ctx.setAnimGraphVariable(second, "flag", "wired");
    expect(first.getVariable("$flag")).toBe("a");
    expect(second.getVariable("$flag")).toBe("wired");
    expect(ctx.getAnimGraphVariable(first, "flag")).toBe("a");
    expect(ctx.getAnimGraphVariable(second, "flag")).toBe("wired");
    ctx.setAnimGraphVariable(actor, "flag", "ignored");
    expect(first.getVariable("$flag")).toBe("a");
    expect(second.getVariable("$flag")).toBe("wired");
  });

  it("keeps a light's and a camera's value when it is set to one that is not a finite number", () => {
    const lamp = new Actor({ classId: "Lamp" });
    lamp.attachComponent(new ActorComponent({ classId: "LightComponent" }));
    lamp.attachComponent(new ActorComponent({ classId: "CameraComponent" }));
    const ctx = new ScriptHost(stubServices()).createContext(lamp, 0, 0);
    ctx.setLightIntensity(lamp, 3);
    ctx.setLightColor(lamp, { x: 1, y: 0.5, z: 0 });
    ctx.setCameraFieldOfView(lamp, 40);
    ctx.setCameraOrthographicSize(lamp, 200);
    for (const value of [NaN, Infinity, undefined as never]) {
      ctx.setLightIntensity(lamp, value);
      ctx.setLightColor(lamp, { x: 0, y: value ?? NaN, z: 0 });
      ctx.setCameraFieldOfView(lamp, value);
      ctx.setCameraOrthographicSize(lamp, value);
    }
    expect([ctx.getLightIntensity(lamp), ctx.getCameraFieldOfView(lamp), ctx.getCameraOrthographicSize(lamp)]).toEqual([3, 40, 200]);
    expect(ctx.getLightColor(lamp)).toEqual({ x: 1, y: 0.5, z: 0, w: 1 });
  });

  it("holds a camera's field of view to 1 to 179 degrees, set by its node or as the component's variable", () => {
    const rig = new Actor({ classId: "Rig" });
    const lens = new ActorComponent({ classId: "CameraComponent" }), other = new ActorComponent({ classId: "Lens" });
    rig.attachComponent(lens);
    rig.attachComponent(other);
    const ctx = new ScriptHost(stubServices()).createContext(rig, 0, 0);
    const read = (value: unknown) => {
      ctx.setCameraFieldOfView(rig, value as number);
      const byNode = lens.getVariable("fieldOfView");
      lens.setVariable("fieldOfView", 60);
      ctx.$setVariableOn(lens, "fieldOfView", value);
      const byVariable = lens.getVariable("fieldOfView");
      lens.setVariable("fieldOfView", 60);
      return [byNode, byVariable];
    };
    expect([-30, 0, 0.5, 1, 90, 179, 180, 400].map(read)).toEqual([[1, 1], [1, 1], [1, 1], [1, 1], [90, 90], [179, 179], [179, 179], [179, 179]]);
    expect(read(NaN)).toEqual([60, 60]);
    // A project component's own variable of that name takes any value.
    ctx.$setVariableOn(other, "fieldOfView", 400);
    expect(other.getVariable("fieldOfView")).toBe(400);
  });

  // What each value given to Set leaves, over `held`: the Get, and what the component is drawn with.
  const SIZE_WRITES = [[0, 1], [-20, 1], [40, 40], [1e6, 1e6], [NaN, 300], [Infinity, 300]];
  const SCALE_WRITES = [[0, 0.1], [-1, 0.1], [0.4, 0.4], [7, 1], [NaN, 0.5]];
  it.each([
    ["PortalComponent", "width", 300, parsePortalProperties, SIZE_WRITES],
    ["PortalComponent", "height", 300, parsePortalProperties, SIZE_WRITES],
    ["PortalComponent", "maxRecursion", 4, parsePortalProperties, [[0, 0], [-3, 0], [2.6, 3], [99, 6], [NaN, 4]]],
    ["PortalComponent", "maxViewDistance", 500, parsePortalProperties, [[0, 0], [-1, 0], [1e6, 1e6], [NaN, 500]]],
    ["PortalComponent", "resolutionScale", 0.5, parsePortalProperties, SCALE_WRITES],
    ["MirrorComponent", "width", 300, parseMirrorProperties, SIZE_WRITES],
    ["MirrorComponent", "height", 300, parseMirrorProperties, SIZE_WRITES],
    ["MirrorComponent", "resolutionScale", 0.5, parseMirrorProperties, SCALE_WRITES],
    ["AreaRectLightComponent", "width", 300, parseAreaRectLightProperties, [[0, 0.0001], [-20, 0.0001], [1e6, 1e6], [NaN, 300]]],
    ["AreaRectLightComponent", "height", 300, parseAreaRectLightProperties, [[0, 0.0001], [-20, 0.0001], [1e6, 1e6], [NaN, 300]]],
    ["AreaRectLightComponent", "intensity", 3, parseAreaRectLightProperties, [[0, 0], [-2, 0], [50, 50], [NaN, 3]]],
  ] as Array<[string, string, number, (value: unknown) => object, number[][]]>)("holds a %s's %s to what it can draw with", (classId, name, held, parse, writes) => {
    const door = new Actor({ classId: "Door" });
    const component = new ActorComponent({ classId });
    door.attachComponent(component);
    const ctx = new ScriptHost(stubServices()).createContext(door, 0, 0);
    const after = (value: number) => {
      component.setVariable(name, held);
      ctx.$setVariableOn(component, name, value);
      const read = ctx.$getVariableFrom(component, name);
      return [read, (parse({ [name]: read }) as Record<string, unknown>)[name]];
    };
    expect(writes.map(([value]) => after(value!))).toEqual(writes.map(([, kept]) => [kept, kept]));
    // With no value yet, one that is not finite leaves the default: the component draws with it, whether the write is
    // refused before it is stored or stored as the default.
    component.variables.delete(name);
    ctx.$setVariableOn(component, name, NaN);
    expect((parse({ [name]: component.getVariable(name) }) as Record<string, unknown>)[name]).toBe((parse({}) as Record<string, unknown>)[name]);
  });

  it("holds an Area Rect Light's Intensity to 0 or more when Set Light Intensity sets it", () => {
    const lamp = new Actor({ classId: "Lamp" });
    lamp.attachComponent(new ActorComponent({ classId: "AreaRectLightComponent" }));
    const ctx = new ScriptHost(stubServices()).createContext(lamp, 0, 0);
    ctx.setLightIntensity(lamp, -2);
    expect(ctx.getLightIntensity(lamp)).toBe(0);
  });

  it("warns once per node and object when a Light, Camera or Anim Graph Variable node gets an object without that component", () => {
    const crate = new Actor({ classId: "Crate" });
    crate.setVariable("name", "Crate");
    const lamp = new Actor({ classId: "Lamp" });
    lamp.setVariable("name", "Lamp");
    lamp.attachComponent(new ActorComponent({ classId: "LightComponent" }));
    const reports: Array<{ severity: string; code: string; message: string; nodeId: string | undefined }> = [];
    let nodeId = "n1";
    const ctx = new ScriptHost(stubServices({
      locateScriptNode: () => ({ assetGuid: "crate-class", graphId: "event-graph", nodeId }),
      reportScriptDiagnostic: ({ severity, code, message, location }) => { reports.push({ severity, code, message, nodeId: location?.nodeId }); },
    })).createContext(crate, 0, 0);

    ctx.setLightIntensity(crate, 3);
    ctx.setLightIntensity(crate, 4);
    ctx.setLightColor(crate, { x: 1, y: 0, z: 0 });
    ctx.setLightEnabled(crate, false);
    ctx.setCameraFieldOfView(crate, 90);
    ctx.setCameraOrthographicSize(lamp, 500);
    ctx.setAnimGraphVariable(crate, "speed", 1);
    expect(ctx.getAnimGraphVariable(crate, "speed")).toBeUndefined();
    // A light that exists is set without a report; an empty reference is the null-access report's job.
    ctx.setLightIntensity(lamp, 2);
    ctx.setLightIntensity(null, 2);
    nodeId = "n2";
    ctx.setLightIntensity(crate, 5);

    const warning = (message: string, at = "n1") => ({ severity: "warning", code: "script.missing_component", message, nodeId: at });
    expect(reports).toEqual([
      warning('Set Light Intensity has no effect on "Crate": it has no Light component.'),
      warning('Set Light Color has no effect on "Crate": it has no Light component.'),
      warning('Set Light Enabled has no effect on "Crate": it has no Light component.'),
      warning('Set Field of View has no effect on "Crate": it has no Camera component.'),
      warning('Set Orthographic Size has no effect on "Lamp": it has no Camera component.'),
      warning('Set Anim Graph Variable has no effect on "Crate": it is not an Animation Graph component.'),
      warning('Get Anim Graph Variable reads nothing from "Crate": it is not an Animation Graph component.'),
      warning('Set Light Intensity has no effect on "Crate": it has no Light component.', "n2"),
    ]);
  });

  it("reports Add Component of a component the actor's context cannot hold at the node, and adds nothing", () => {
    const hero = new Actor({ classId: "Hero" });
    hero.setVariable("name", "Hero");
    const panel = new Actor({ classId: "Panel" });
    panel.setVariable("name", "Panel");
    panel.sceneLayerId = "hud-layer";
    const added: string[] = [];
    const reports: Array<{ severity: string; code: string; message: string }> = [];
    const ctx = new ScriptHost(stubServices({
      addComponent: (_actor, classId) => { added.push(classId); return null; },
      locateScriptNode: () => ({ assetGuid: "hero-class", graphId: "event-graph", nodeId: "add" }),
      reportScriptDiagnostic: ({ severity, code, message }) => { reports.push({ severity, code, message }); },
    })).createContext(hero, 0, 0);

    expect(ctx.addComponent(panel, "CameraComponent")).toBeNull();
    expect(ctx.addComponent(hero, "2DVerticalBoxComponent")).toBeNull();
    ctx.addComponent(hero, "MeshComponent");

    expect(added).toEqual(["MeshComponent"]);
    expect(reports).toEqual([
      { severity: "warning", code: "script.component_context",
        message: 'Add Component cannot add a Camera to "Panel": a Scene Layer actor cannot hold it.' },
      { severity: "warning", code: "script.component_context",
        message: 'Add Component cannot add a 2D Vertical Box to "Hero": it works only on Scene Layer actors.' },
    ]);
  });

  it("warns once per component and name when Get or Set Anim Graph Variable names a variable its Animation Graph does not declare, which Set leaves alone", () => {
    const actor = new Actor({ classId: "Hero" });
    actor.setVariable("name", "Knight");
    const graph = new ActorComponent({ classId: "AnimationGraphComponent" });
    actor.attachComponent(graph);
    graph.setVariable("$speed", 3);
    const warnings: string[] = [];
    const ctx = new ScriptHost(stubServices({
      log: (level, _category, message) => { if (level === "warning") warnings.push(message); },
      animGraphs: { variableNames: (target: unknown) => (target === graph ? { graph: "Locomotion", names: ["speed"] } : undefined) } as never,
    })).createContext(actor, 0, 0);
    expect(ctx.getAnimGraphVariable(graph, "speed")).toBe(3);
    expect(ctx.getAnimGraphVariable(graph, "Sped")).toBeUndefined();
    expect(ctx.getAnimGraphVariable(graph, "Sped")).toBeUndefined();
    expect(warnings).toEqual([
      "Get Anim Graph Variable: the Animation Graph \"Locomotion\" of Knight has no variable \"Sped\". Use one of: speed.",
    ]);
    ctx.setAnimGraphVariable(graph, "Sped", 5);
    ctx.setAnimGraphVariable(graph, "Sped", 6);
    ctx.setAnimGraphVariable(graph, "speed", 7);
    expect([graph.getVariable("$Sped"), graph.getVariable("$speed")]).toEqual([undefined, 7]);
    expect(warnings.slice(1)).toEqual([
      "Set Anim Graph Variable: the Animation Graph \"Locomotion\" of Knight has no variable \"Sped\". Use one of: speed.",
    ]);
  });

  it("keeps an Enum variable's value when Set Anim Graph Variable gives no member of its Enum, and warns once per value", () => {
    const actor = new Actor({ classId: "Hero" });
    actor.setVariable("name", "Knight");
    const graph = new ActorComponent({ classId: "AnimationGraphComponent" });
    actor.attachComponent(graph);
    graph.setVariable("$Stance", "Standing");
    const members = ["Standing", "Crouched"];
    const warnings: string[] = [];
    const ctx = new ScriptHost(stubServices({
      log: (level, _category, message) => { if (level === "warning") warnings.push(message); },
      animGraphs: { refusedEnumValue: (_target: unknown, name: string, value: unknown) =>
        name === "Stance" && !members.includes(value as string) ? { graph: "Loco", members } : undefined } as never,
    })).createContext(actor, 0, 0);
    ctx.setAnimGraphVariable(graph, "Stance", "Crouched");
    expect(graph.getVariable("$Stance")).toBe("Crouched");
    ctx.setAnimGraphVariable(graph, "Stance", "Prone");
    ctx.setAnimGraphVariable(graph, "Stance", "Prone");
    ctx.setAnimGraphVariable(graph, "Stance", 1);
    expect(graph.getVariable("$Stance")).toBe("Crouched");
    expect(warnings).toEqual([
      'Set Anim Graph Variable: "Prone" is not a member of the Enum of the variable "Stance" in the Animation Graph "Loco" of Knight, so it keeps its value. Use one of: Standing, Crouched.',
      'Set Anim Graph Variable: 1 is not a member of the Enum of the variable "Stance" in the Animation Graph "Loco" of Knight, so it keeps its value. Use one of: Standing, Crouched.',
    ]);
  });

  it("reports a layout option name the setter does not know once, and changes nothing", () => {
    const actor = new Actor({ classId: "Panel" });
    const warnings: string[] = [];
    const ctx = new ScriptHost(stubServices({
      log: (level, _category, message) => { if (level === "warning") warnings.push(message); },
    })).createContext(actor, 0, 0);
    ctx.setLayoutBlock(actor, "slot", { size: "Fill", horizontalAlignment: "left" });
    ctx.setLayoutBlock(actor, "slot", { size: "Fill" });
    ctx.setLayoutBlock(actor, "container", { clipping: "hidden" });
    expect(warnings).toEqual([
      "Set Slot Size does not know \"Fill\", so it leaves Size as it was. Use auto or fill.",
      "Set Clipping does not know \"hidden\", so it leaves Clipping as it was. Use inherit, overflow or clip.",
    ]);
    expect(actor.getVariable("layoutSlot")).toMatchObject({ horizontalAlignment: "left" });
    expect((actor.getVariable("layoutSlot") as { size?: unknown }).size).not.toBe("Fill");
  });

  it("gets and sets the Tick Mode of the wired AnimationGraphComponent by member name", () => {
    const actor = new Actor({ classId: "Hero" });
    const graph = new ActorComponent({ classId: "AnimationGraphComponent" });
    actor.attachComponent(graph);
    const ctx = new ScriptHost(stubServices()).createContext(actor, 0, 0);
    expect(ctx.getAnimGraphTickMode(graph)).toBe("Always");
    ctx.setAnimGraphTickMode(graph, "When Visible");
    expect(graph.getVariable("tickMode")).toBe("whenVisible");
    expect(ctx.getAnimGraphTickMode(graph)).toBe("When Visible");
    ctx.setAnimGraphTickMode(graph, "Never");
    ctx.setAnimGraphTickMode(actor, "Always");
    expect(ctx.getAnimGraphTickMode(graph)).toBe("Never");
    expect(ctx.getAnimGraphTickMode(actor)).toBe("Always");
  });

  it("jumps and reads current state only on the wired AnimationGraphComponent", () => {
    const actor = new Actor({ classId: "Hero" });
    const first = new ActorComponent({ classId: "AnimationGraphComponent" });
    const second = new ActorComponent({ classId: "AnimationGraphComponent" });
    actor.attachComponent(first);
    actor.attachComponent(second);
    const jumped: unknown[] = [];
    const queried: unknown[] = [];
    const ctx = new ScriptHost(
      stubServices({
        animGraphs: {
          playSlotAnimation: () => 0,
          stopSlotAnimation: () => {},
          isSlotActive: () => false,
          getCurrentState: (target) => {
            if (target !== first && target !== second) return null;
            queried.push(target);
            return target === second
              ? { id: "run", name: "Run" }
              : { id: "idle", name: "Idle" };
          },
          jumpToState: (target, state) => {
            if (target !== first && target !== second) return;
            jumped.push({ target, state });
          },
        },
      }),
    ).createContext(actor, 0, 0);
    ctx.jumpAnimGraphState(second, "Run");
    ctx.jumpAnimGraphState(actor, "Ignored");
    expect(jumped).toEqual([{ target: second, state: "Run" }]);
    expect(ctx.getAnimGraphCurrentState(first)).toEqual({
      id: "idle",
      name: "Idle",
    });
    expect(ctx.getAnimGraphCurrentState(second)).toEqual({
      id: "run",
      name: "Run",
    });
    expect(queried).toEqual([first, second]);
  });

  it("resolves getComponentById by live guid and remapped sourceId", () => {
    const actor = new Actor({ classId: "Hero" });
    const text = new ActorComponent({
      classId: "Text3DComponent",
      guid: "live-id",
      sourceId: "text-1",
    });
    actor.attachComponent(text);
    const ctx = new ScriptHost(stubServices()).createContext(actor, 0, 0);
    expect(ctx.getComponentById(actor, "live-id")).toBe(text);
    expect(ctx.getComponentById(actor, "text-1")).toBe(text);
    expect(ctx.getComponentById(actor, "missing")).toBeNull();
  });

  it("dispatches a prefab-bound entry when Play invokes the remapped live guid", async () => {
    const logs: string[] = [];
    const host = new ScriptHost(
      stubServices({
        log: (_severity, category) => {
          logs.push(category);
        },
      }),
    );
    await host.load({
      assetGuid: "hero-script",
      classId: "Hero",
      source:
        'export function onHit(ctx) { ctx.log("log", "Hit", "ok"); }\n',
      anchors: [],
      entryPoints: [
        {
          name: "onHit",
          event: "onHit",
          isAsync: false,
          componentId: "prefab-col",
        },
      ],
    });
    const actor = new Actor({ classId: "Hero" });
    actor.attachComponent(
      new ActorComponent({
        classId: "ColliderComponent",
        guid: "live-col",
        sourceId: "prefab-col",
      }),
    );
    host.invokeEvent("Hero", "onHit", actor, {}, "live-col");
    expect(logs).toEqual(["Hit"]);
  });

  it("does not run leftover unbound component events when invoke carries a component id", async () => {
    const logs: string[] = [];
    const host = new ScriptHost(
      stubServices({
        log: (_severity, category) => {
          logs.push(category);
        },
      }),
    );
    await host.load({
      assetGuid: "hero-script",
      classId: "Hero",
      source: [
        'export function onHit(ctx) { ctx.log("log", "Unbound", "ok"); }',
        'export function onHit_2(ctx) { ctx.log("log", "Bound", "ok"); }',
        'export function onBeginPlay(ctx) { ctx.log("log", "Play", "ok"); }',
        "",
      ].join("\n"),
      anchors: [],
      entryPoints: [
        { name: "onHit", event: "onHit", isAsync: false },
        {
          name: "onHit_2",
          event: "onHit",
          isAsync: false,
          componentId: "prefab-col",
        },
        { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
      ],
    });
    const actor = new Actor({ classId: "Hero" });
    actor.attachComponent(
      new ActorComponent({
        classId: "ColliderComponent",
        guid: "live-col",
        sourceId: "prefab-col",
      }),
    );
    host.invokeEvent("Hero", "onHit", actor, {}, "live-col");
    expect(logs).toEqual(["Bound"]);
    host.invokeEvent("Hero", "onBeginPlay", actor);
    expect(logs).toEqual(["Bound", "Play"]);
  });
});
