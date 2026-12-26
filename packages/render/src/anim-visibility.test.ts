import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { CommandMessage } from "@haptic/bridge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnimVisibilityGate } from "./anim-visibility";
import { tableDrops } from "@haptic/test-kit";

type AnimStateCommand = Extract<CommandMessage, { type: "animState" }>;

let engine: NullEngine;
let scene: Scene;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  // Looks down +Z from the origin.
  const camera = new FreeCamera("camera", new Vector3(0, 0, 0), scene);
  camera.setTarget(new Vector3(0, 0, 10));
  scene.activeCamera = camera;
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
});

/** An actor root (an empty mesh, as a model's) holding a 1 m body. */
function actorAt(name: string, position: Vector3): AbstractMesh {
  const root = new Mesh(name, scene);
  const body = MeshBuilder.CreateBox(`${name}-body`, { size: 1 }, scene);
  body.parent = root;
  root.position.copyFrom(position);
  root.computeWorldMatrix(true);
  body.computeWorldMatrix(true);
  return root;
}

function setup(castShadows: boolean) {
  const meshes = new Map<number, AbstractMesh>();
  const pendingAnimState = new Map<number, AnimStateCommand>();
  const meshSorting = new Map<number, { castShadows?: boolean }>();
  const applied: string[] = [];
  const gate = new AnimVisibilityGate(scene, { meshes, pendingAnimState, meshSorting }, (command) => applied.push(`${command.slotId}:${command.stateId}`));
  const state = (slotId: number, stateId: string, whenVisible = true): AnimStateCommand => {
    const command: AnimStateCommand = { type: "animState", slotId, stateId, normalisedTime: 0, blendWeights: {}, ...(whenVisible ? { whenVisible } : {}) };
    pendingAnimState.set(slotId, command);
    return command;
  };
  const place = (slotId: number, position: Vector3) => {
    meshes.set(slotId, actorAt(`actor-${slotId}`, position));
    meshSorting.set(slotId, { castShadows });
  };
  return { gate, applied, state, place, meshes, pendingAnimState };
}

describe("AnimVisibilityGate", () => {
  it("empties no Set and deletes from none as each frame's states come and are posed", () => {
    const { gate, applied, state, place } = setup(false);
    for (let slot = 0; slot < 20; slot++) place(slot, new Vector3(0, 0, slot < 10 ? 10 : -10));
    const drops = tableDrops("anim-visibility.ts", () => {
      for (let frame = 0; frame < 5; frame++) {
        for (let slot = 0; slot < 20; slot++) gate.offer(state(slot, `f${frame}`));
        gate.flush();
      }
    });
    expect(drops).toEqual({ clears: 0, deletes: 0 });
    // Those in view are posed at each frame, in the order they came; the others wait.
    expect(applied.slice(-10)).toEqual(Array.from({ length: 10 }, (_, slot) => `${slot}:f4`));
    expect(applied).toHaveLength(50);
    expect([gate.isHeld(3), gate.isHeld(13)]).toEqual([false, true]);
  });

  it("poses a slot once per flush, from its latest state, however many states arrived since", () => {
    const { gate, applied, state, place } = setup(false);
    place(1, new Vector3(0, 0, 10));
    place(2, new Vector3(0, 0, 10));
    // Four catch-up ticks arrive in one advance: nothing is posed as they arrive.
    for (const stateId of ["a", "b", "c", "d"]) {
      gate.offer(state(1, stateId, false));
      gate.offer(state(2, stateId));
    }
    expect(applied).toEqual([]);
    gate.flush();
    expect(applied).toEqual(["1:d", "2:d"]);
    // Posed: a second flush (before the render that follows the snapshot) poses nothing again.
    gate.flush();
    expect(applied).toEqual(["1:d", "2:d"]);
    gate.offer(state(1, "e", false));
    gate.flush();
    expect(applied).toEqual(["1:d", "2:d", "1:e"]);
  });

  it("poses every state that steps on each pose as it arrives, and none of the states it replaced", () => {
    const { gate, applied, state, place } = setup(false);
    place(1, new Vector3(0, 0, 10));
    place(2, new Vector3(0, 0, -10));
    const springs = (slotId: number, stateId: string, whenVisible: boolean): AnimStateCommand => {
      const command = state(slotId, stateId, whenVisible);
      command.boneModifiers = [{ kind: "springBones" } as NonNullable<AnimStateCommand["boneModifiers"]>[number]];
      return command;
    };
    // Spring Bones advance by each command's time step: each is posed, in order, on arrival.
    gate.offer(state(1, "plain", false));
    gate.offer(springs(1, "s1", false));
    gate.offer(springs(1, "s2", false));
    expect(applied).toEqual(["1:s1", "1:s2"]);
    // The plain state before them was replaced, and what arrived is posed: a flush adds nothing.
    gate.flush();
    expect(applied).toEqual(["1:s1", "1:s2"]);
    // Out of view, a When Visible one is still held, and posed once from its latest when seen.
    gate.offer(springs(2, "s1", true));
    gate.offer(springs(2, "s2", true));
    gate.flush();
    expect(applied).toEqual(["1:s1", "1:s2"]);
    expect(gate.isHeld(2)).toBe(true);
    gate.flushSlot(2);
    expect(applied).toEqual(["1:s1", "1:s2", "2:s2"]);
  });

  it("drops a waiting state whose slot is gone", () => {
    const { gate, applied, state, place, pendingAnimState } = setup(false);
    place(1, new Vector3(0, 0, 10));
    gate.offer(state(1, "walk", false));
    pendingAnimState.delete(1);
    gate.flush();
    gate.flushSlot(1);
    expect(applied).toEqual([]);
    expect(gate.isHeld(1)).toBe(false);
  });

  it("poses a When Visible actor in view at the next flush and holds one out of view until it comes into view", () => {
    const { gate, applied, state, place, meshes } = setup(false);
    place(1, new Vector3(0, 0, 10));
    place(2, new Vector3(0, 0, -10));
    gate.offer(state(1, "walk"));
    gate.offer(state(2, "walk"));
    gate.offer(state(2, "run"));
    gate.flush();
    expect(applied).toEqual(["1:walk"]);
    expect(gate.isHeld(2)).toBe(true);
    gate.flush();
    expect(applied).toEqual(["1:walk"]);
    // Behind the camera, then in front: the latest state is posed once.
    const root = meshes.get(2)!;
    root.position.set(0, 0, 12);
    root.computeWorldMatrix(true);
    gate.flush();
    expect(applied).toEqual(["1:walk", "2:run"]);
    expect(gate.isHeld(2)).toBe(false);
  });

  it("measures an actor again once its slot's visual changed, so a larger Model loaded into the same root is seen", () => {
    const { gate, applied, state, place, meshes } = setup(false);
    // A 1 m body 30 m to the side at 10 m: well outside the view.
    place(1, new Vector3(30, 0, 10));
    gate.offer(state(1, "walk"));
    gate.flush();
    expect(applied).toEqual([]);
    const root = meshes.get(1)!;
    for (const child of root.getChildMeshes()) child.dispose();
    const larger = MeshBuilder.CreateBox("larger", { size: 60 }, scene);
    larger.parent = root;
    larger.computeWorldMatrix(true);
    gate.visualChanged(1);
    gate.flush();
    expect(applied).toEqual(["1:walk"]);
  });

  it("poses an Always actor wherever it is, and a waiting actor at once when something reads its pose", () => {
    const { gate, applied, state, place } = setup(false);
    place(1, new Vector3(0, 0, -10));
    gate.offer(state(1, "idle", false));
    gate.flush();
    expect(applied).toEqual(["1:idle"]);
    gate.offer(state(1, "walk"));
    gate.flush();
    expect(applied).toEqual(["1:idle"]);
    gate.flushSlot(1);
    expect(applied).toEqual(["1:idle", "1:walk"]);
    gate.flushSlot(1);
    expect(applied).toHaveLength(2);
    // A ragdoll capture between a state's arrival and the next flush reads that state's pose, posed once.
    gate.offer(state(1, "fall", false));
    gate.flushSlot(1);
    expect(applied).toEqual(["1:idle", "1:walk", "1:fall"]);
    gate.flush();
    expect(applied).toHaveLength(3);
  });

  it("counts a shadow caster near the view as seen, so its shadow keeps moving", () => {
    const quiet = setup(false);
    // Just outside the left edge of the view, beside the frustum.
    quiet.place(1, new Vector3(-9, 0, 5));
    quiet.gate.offer(quiet.state(1, "walk"));
    quiet.gate.flush();
    expect(quiet.applied).toEqual([]);
    const caster = setup(true);
    caster.place(2, new Vector3(-9, 0, 5));
    caster.gate.offer(caster.state(2, "walk"));
    caster.gate.flush();
    expect(caster.applied).toEqual(["2:walk"]);
  });

  it("treats an actor without bounds yet (a model still loading) as seen", () => {
    const { gate, applied, state, meshes } = setup(false);
    const root = new Mesh("loading", scene);
    root.position.set(0, 0, -10);
    meshes.set(1, root);
    gate.offer(state(1, "walk"));
    gate.flush();
    expect(applied).toEqual(["1:walk"]);
  });

  it("coalesces stateless footPlacement and world-space lookAt/twoBoneIk across catch-up offers into one flush", () => {
    const { gate, applied, state, place } = setup(false);
    place(1, new Vector3(0, 0, 10));
    const withModifier = (stateId: string, modifier: NonNullable<AnimStateCommand["boneModifiers"]>[number]): AnimStateCommand => {
      const command = state(1, stateId, false);
      command.boneModifiers = [modifier];
      return command;
    };
    gate.offer(withModifier("fp1", { kind: "footPlacement", bone: "FootL", alpha: 1, feet: ["FootL"], traceUp: 0.5, traceDown: 0.5, alignToGround: true }));
    gate.offer(withModifier("fp2", { kind: "footPlacement", bone: "FootL", alpha: 1, feet: ["FootL"], traceUp: 0.5, traceDown: 0.5, alignToGround: true }));
    expect(applied).toEqual([]);
    gate.flush();
    expect(applied).toEqual(["1:fp2"]);

    gate.offer(withModifier("la1", { kind: "lookAt", bone: "Head", alpha: 1, target: [0, 1, 5], targetSpace: "world", aimAxis: [0, 0, 1], limitDegrees: 90 }));
    gate.offer(withModifier("ik1", { kind: "twoBoneIk", bone: "Hand", alpha: 1, effector: [1, 1, 5], effectorSpace: "world", jointTargetSpace: "actor", maxStretch: 1, keepEffectorRotation: false }));
    expect(applied).toEqual(["1:fp2"]);
    gate.flush();
    expect(applied).toEqual(["1:fp2", "1:ik1"]);
  });

  it("tests visibility once per tracked slot per flush and skips publishing when flush(false) is called", () => {
    const meshes = new Map<number, AbstractMesh>();
    const pendingAnimState = new Map<number, AnimStateCommand>();
    const meshSorting = new Map<number, { castShadows?: boolean }>();
    const applied: string[] = [];
    const masks: Array<{ bits: number; maxSlot: number }> = [];
    const gate = new AnimVisibilityGate(
      scene,
      { meshes, pendingAnimState, meshSorting },
      (command) => applied.push(`${command.slotId}:${command.stateId}`),
      (visible, maxSlotId) => masks.push({ bits: visible[0]!, maxSlot: maxSlotId }),
    );
    const inView = actorAt("in-view", new Vector3(0, 0, 10));
    const behind = actorAt("behind", new Vector3(0, 0, -10));
    meshes.set(0, inView);
    meshes.set(1, behind);
    meshSorting.set(0, { castShadows: false });
    meshSorting.set(1, { castShadows: false });
    const offerState = (slotId: number, stateId: string) => {
      const command: AnimStateCommand = { type: "animState", slotId, stateId, normalisedTime: 0, blendWeights: {}, whenVisible: true };
      pendingAnimState.set(slotId, command);
      gate.offer(command);
    };
    offerState(0, "walk");
    offerState(1, "idle");
    // Pre-snapshot flush(false) poses visible waiting slots without publishing a visibility mask.
    gate.flush(false);
    expect(applied).toEqual(["0:walk"]);
    expect(masks).toEqual([]);

    // Offer again and run full flush(true): camera.isInFrustum runs once per tracked slot (2 total, not 4).
    offerState(0, "run");
    const frustumSpy = vi.spyOn(scene.activeCamera!, "isInFrustum");
    gate.flush(true);
    expect(frustumSpy).toHaveBeenCalledTimes(2);
    expect(applied).toEqual(["0:walk", "0:run"]);
    expect(masks).toEqual([{ bits: (0xffffffff & ~(1 << 1)) >>> 0, maxSlot: 1 }]);
    expect((masks[0]!.bits & (1 << 0)) !== 0).toBe(true);
    expect((masks[0]!.bits & (1 << 1)) !== 0).toBe(false);
  });

  it("tells the worker every slot is seen once no When Visible slot is left, so one that returns unseen runs again", () => {
    const meshes = new Map<number, AbstractMesh>();
    const pendingAnimState = new Map<number, AnimStateCommand>();
    const meshSorting = new Map<number, { castShadows?: boolean }>();
    const masks: Array<{ words: number[]; maxSlot: number }> = [];
    const gate = new AnimVisibilityGate(
      scene,
      { meshes, pendingAnimState, meshSorting },
      () => undefined,
      (visible, maxSlotId) => masks.push({ words: [...visible], maxSlot: maxSlotId }),
    );
    meshes.set(0, actorAt("behind", new Vector3(0, 0, -10)));
    meshSorting.set(0, { castShadows: false });
    const offer = (whenVisible: boolean) => {
      const command: AnimStateCommand = { type: "animState", slotId: 0, stateId: "idle", normalisedTime: 0, blendWeights: {}, ...(whenVisible ? { whenVisible } : {}) };
      pendingAnimState.set(0, command);
      gate.offer(command);
    };
    offer(true);
    gate.flush();
    expect(masks).toEqual([{ words: [0xfffffffe], maxSlot: 0 }]);
    // Another mode takes the slot over while it is out of view: the worker must not keep its unseen bit.
    offer(false);
    gate.flush();
    gate.flush();
    expect(masks).toEqual([{ words: [0xfffffffe], maxSlot: 0 }, { words: [], maxSlot: -1 }]);
  });
});
