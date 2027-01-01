import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createDefaultScene, type PhysicsWorldKind, type PixelMatchedContext } from "@haptic/core";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { RenderSlots } from "./render-slots";
import { RuntimeCamera } from "./runtime-camera";
import { RuntimeSubsystems } from "./runtime-subsystems";

function fixture(options: { physicsKind?: PhysicsWorldKind; canvas?: { width: number; height: number }; pixelMatched?: PixelMatchedContext } = {}) {
  const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
  const subsystems = new RuntimeSubsystems();
  const slots = new RenderSlots(subsystems, { ensureCapacity: () => {}, findActor: (guid) => world.findActor(guid) });
  const scene = createDefaultScene();
  scene.settings.defaultCameraActorId = null;
  const emitted: CommandMessage[] = [];
  const warnings: string[] = [];
  const traces: Array<{ start: unknown; end: unknown }> = [];
  const overlaps: unknown[] = [];
  const cursor = { x: 0, y: 0, pressed: false };
  const physics = {
    kind: options.physicsKind ?? "3d",
    main: {
      lineTrace: (start: unknown, end: unknown) => {
        traces.push({ start, end });
        return { hit: false, location: null, normal: null, distance: 0, actorId: null, bodyId: null };
      },
      sphereOverlap: (center: unknown) => {
        overlaps.push(center);
        return { actorIds: ["box"], bodyIds: [7] };
      },
    },
    layer: () => ({
      sphereOverlap: (center: unknown) => {
        overlaps.push(center);
        return { actorIds: ["button"], bodyIds: [3] };
      },
    }),
  };
  const camera = subsystems.register(new RuntimeCamera({
    world: () => world,
    playScene: () => scene,
    frameId: () => 0,
    slot: (actor) => slots.actorSlot(actor),
    slotOwner: (slotId) => slots.owner(slotId),
    guidSlot: (guid) => slots.guidSlot(guid),
    cursor: () => cursor,
    touches: () => [],
    sceneCursor: () => cursor,
    sceneTouches: () => [],
    overlay: () => ({
      canvasSize: () => options.canvas ?? { width: 1, height: 1 },
      viewBounds: (layer) => layer?.ownerComponent ? { width: 4, height: 2, center: [0, 0] } : { width: 32, height: 18, center: [0, 0] },
      pixelMatchContext: () => options.pixelMatched ?? { design: { width: 1920, height: 1080 }, output: { width: 1920, height: 1080 }, pixelsPerUnit: 100 },
    }),
    pixelMatchedCameras: options.pixelMatched !== undefined,
    physics: () => physics as never,
    traceDebugDraw: false,
    warn: (message) => warnings.push(message),
    emit: (command) => emitted.push(command),
  }));
  const spawn = (guid: string, spawnOptions: { camera?: boolean; layer?: string } = {}) => {
    const actor = world.createActor({ guid, classId: "Actor", sceneLayerId: spawnOptions.layer ?? null });
    if (spawnOptions.camera ?? true) actor.attachComponent(world.createComponent({ guid: `${guid}-camera`, classId: "CameraComponent" }));
    world.spawnActorNow(actor);
    slots.allocate(actor);
    return actor;
  };
  /** A placed actor in the Scene document, as the Default Camera and Attempt Possess View Target read them. */
  const author = (id: string, components: Array<{ id: string; classId: string; properties?: Record<string, unknown> }>) => {
    scene.actors.push({
      id, name: id, classId: "Actor", parentId: null, visible: true, locked: false, folderId: null,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: components.map((component) => ({ properties: {}, ...component })),
    });
  };
  const remove = (actor: Actor) => {
    world.destroyActorInstance(actor);
    world.flushPending();
  };
  const possessions = () => emitted.flatMap((command) => command.type === "possessCamera" ? [command.slotId] : []);
  return { world, slots, scene, camera, cursor, spawn, author, remove, emitted, possessions, warnings, traces, overlaps };
}

describe("RuntimeCamera possession", () => {
  it("keeps the Layer Camera in view until a camera actor is possessed", () => {
    const f = fixture();
    f.spawn("idle");
    expect(f.camera.cameraActor()).toBeNull();
    expect(f.camera.cameraComponent()).toBeNull();
    f.camera.possessStartCamera();
    expect(f.possessions()).toEqual([]);
    expect(f.camera.cameraActor()).toBeNull();
  });

  it("possesses the Default Camera at the start of the Scene, before any opted-in camera", () => {
    const f = fixture();
    f.author("opted", [{ id: "lens", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }]);
    f.author("rig", [{ id: "lens", classId: "CameraComponent" }]);
    f.scene.settings.defaultCameraActorId = "rig";
    f.spawn("opted");
    const rig = f.spawn("rig");
    f.camera.possessStartCamera();
    expect(f.possessions()).toEqual([f.slots.actorSlot(rig)]);
    expect(f.camera.cameraActor()).toBe(rig);
    expect(f.camera.cameraComponent()?.guid).toBe("rig-camera");
  });

  it("falls to an opted-in camera when the Default Camera has no Camera component", () => {
    const f = fixture();
    f.author("prop", [{ id: "mesh", classId: "MeshComponent" }]);
    f.author("opted", [{ id: "lens", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }]);
    f.scene.settings.defaultCameraActorId = "prop";
    f.spawn("prop", { camera: false });
    const opted = f.spawn("opted");
    f.camera.possessStartCamera();
    expect(f.camera.cameraActor()).toBe(opted);
  });

  it("lets a Possess Camera that already ran for the Scene win over the start camera", () => {
    const f = fixture();
    f.author("rig", [{ id: "lens", classId: "CameraComponent" }]);
    f.scene.settings.defaultCameraActorId = "rig";
    f.spawn("rig");
    const chosen = f.spawn("chosen");
    f.camera.possess(chosen);
    f.camera.possessStartCamera();
    expect(f.possessions()).toEqual([f.slots.actorSlot(chosen)]);
    expect(f.camera.cameraActor()).toBe(chosen);
  });

  it("looks through the Camera component it is given, and through the actor's first when that one goes", () => {
    const f = fixture();
    const rig = f.spawn("rig"), slotId = f.slots.actorSlot(rig)!;
    const scope = f.world.createComponent({ guid: "scope", classId: "CameraComponent" });
    rig.attachComponent(scope);
    f.camera.possess(scope);
    expect([f.camera.cameraActor()?.guid, f.camera.cameraComponent()?.guid]).toEqual(["rig", "scope"]);
    // The first component needs no name, and the actor itself means its first.
    f.camera.possess(rig.components[0]);
    f.camera.possess(scope, { seconds: 1, curve: "linear" });
    f.camera.possess(rig);
    expect(f.camera.cameraComponent()?.guid).toBe("rig-camera");
    f.camera.possess(scope);
    scope.destroyed = true;
    expect(f.camera.cameraComponent()?.guid).toBe("rig-camera");
    expect(f.emitted).toEqual([
      { type: "possessCamera", slotId, componentId: "scope" },
      { type: "possessCamera", slotId },
      { type: "possessCamera", slotId, componentId: "scope", blend: { seconds: 1, curve: "linear" } },
      { type: "possessCamera", slotId },
      { type: "possessCamera", slotId, componentId: "scope" },
    ]);
  });

  it("returns the view to the Layer Camera on Possess Camera with None", () => {
    const f = fixture();
    const possessed = f.spawn("possessed");
    f.camera.possess(possessed);
    f.camera.possess(null);
    expect(f.possessions()).toEqual([f.slots.actorSlot(possessed), null]);
    expect(f.camera.cameraActor()).toBeNull();
    // Already on the Layer Camera: nothing more to send.
    f.camera.possess(undefined);
    expect(f.possessions()).toHaveLength(2);
    expect(f.warnings).toEqual([]);
  });

  it("sends Possess Camera With Blend's blend with the possession, and cuts for a blend time of 0", () => {
    const f = fixture();
    const first = f.spawn("first");
    const second = f.spawn("second");
    f.camera.possess(first, { seconds: 1.5, curve: "quadIn" });
    f.camera.possess(second, { seconds: 0, curve: "quadIn" });
    f.camera.possess(null, { seconds: 2, curve: "linear" });
    f.camera.possess(second, { seconds: Number.NaN, curve: "linear" });
    expect(f.emitted.filter((command) => command.type === "possessCamera")).toEqual([
      { type: "possessCamera", slotId: f.slots.actorSlot(first), blend: { seconds: 1.5, curve: "quadIn" } },
      { type: "possessCamera", slotId: f.slots.actorSlot(second) },
      { type: "possessCamera", slotId: null, blend: { seconds: 2, curve: "linear" } },
      { type: "possessCamera", slotId: f.slots.actorSlot(second) },
    ]);
    expect(f.camera.cameraActor()).toBe(second);
  });

  it("warns and returns to the Layer Camera when the target has no Camera component", () => {
    const f = fixture();
    const possessed = f.spawn("possessed");
    const prop = f.spawn("prop", { camera: false });
    f.camera.possess(possessed);
    f.camera.possess(prop);
    expect(f.possessions()).toEqual([f.slots.actorSlot(possessed), null]);
    expect(f.camera.cameraActor()).toBeNull();
    expect(f.warnings).toHaveLength(1);
    expect(f.warnings[0]).toContain("has no Camera component");
  });

  it("possesses a component's owner", () => {
    const f = fixture();
    const rig = f.spawn("rig");
    f.camera.possess(rig.components[0]);
    expect(f.camera.cameraActor()).toBe(rig);
  });

  it("forgets the Scene's possession for the next Scene", () => {
    const f = fixture();
    f.camera.possess(f.spawn("possessed"));
    f.camera.resetPossession();
    expect(f.camera.cameraActor()).toBeNull();
  });

  describe("a possessed slot whose owner no longer qualifies leaves the Layer Camera in view", () => {
    function possessing() {
      const f = fixture();
      const possessed = f.spawn("possessed");
      f.camera.possess(possessed);
      expect(f.camera.cameraActor()).toBe(possessed);
      return { ...f, possessed };
    }

    it("once the owner left the World, before its slot is released", () => {
      const f = possessing();
      f.remove(f.possessed);
      expect(f.slots.owner(f.slots.recordedSlot(f.possessed)!)).toBe(f.possessed);
      expect(f.camera.cameraActor()).toBeNull();
    });

    it("while a destroyed owner is still listed in the World", () => {
      const f = possessing();
      f.possessed.destroyed = true;
      expect(f.world.findActor("possessed")).toBe(f.possessed);
      expect(f.camera.cameraActor()).toBeNull();
    });

    it("once its Camera component is destroyed", () => {
      const f = possessing();
      f.possessed.components[0]!.destroyed = true;
      expect(f.camera.cameraActor()).toBeNull();
      expect(f.camera.cameraComponent()).toBeNull();
    });

    it("when the slot's owner is not the live actor for its guid", () => {
      const f = fixture();
      // Holds a slot and is not destroyed, but was never spawned (or was replaced): not a World actor.
      const ghost = f.world.createActor({ guid: "ghost", classId: "Actor" });
      ghost.attachComponent(f.world.createComponent({ guid: "ghost-camera", classId: "CameraComponent" }));
      f.slots.allocate(ghost);
      f.camera.possess(ghost);
      expect(f.camera.cameraActor()).toBeNull();
      f.world.spawnActorNow(ghost);
      expect(f.camera.cameraActor()).toBe(ghost);
    });

    it("when the owner now records a different slot", () => {
      const f = possessing();
      const possessedSlot = f.slots.actorSlot(f.possessed)!;
      // Allocating again moves the actor's own slot; the old slot still names it as owner.
      const moved = f.slots.allocate(f.possessed);
      expect(moved).not.toBe(possessedSlot);
      expect(f.slots.owner(possessedSlot)).toBe(f.possessed);
      expect(f.camera.cameraActor()).toBeNull();
    });

    it("and forgets the possession when its slot is released, so the slot's next owner is not the camera", () => {
      const f = possessing();
      const slotId = f.slots.actorSlot(f.possessed)!;
      f.remove(f.possessed);
      f.slots.release(slotId);
      const successor = f.spawn("successor");
      expect(f.slots.actorSlot(successor)).toBe(slotId);
      expect(f.camera.cameraActor()).toBeNull();
    });
  });
});

describe("RuntimeCamera cursor projection through a possessed camera", () => {
  /** sin and cos of 18 degrees, the pitch of the Feature Test tour camera's arm. */
  const SIN18 = 0.30901699437494745;
  const COS18 = 0.9510565162951535;

  /** A camera actor at (0, 5, 0) whose Camera component rides a 9 m Spring Arm pitched down 18 degrees. */
  function armRig(canvas = { width: 200, height: 100 }) {
    const f = fixture({ canvas });
    const rig = f.world.createActor({ guid: "rig", classId: "Actor" });
    rig.transform.position = { x: 0, y: 5, z: 0 };
    rig.attachComponent(f.world.createComponent({
      guid: "rig-arm", classId: "SpringArmComponent", variables: { armLength: 9 },
      transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: Math.sin(Math.PI / 20), y: 0, z: 0, w: Math.cos(Math.PI / 20) }, scale: { x: 1, y: 1, z: 1 } },
    }));
    rig.attachComponent(f.world.createComponent({
      guid: "rig-camera", classId: "CameraComponent", parentId: "rig-arm", variables: { fieldOfView: 60, nearClip: 0.1, farClip: 100 },
    }));
    f.world.spawnActorNow(rig);
    f.slots.allocate(rig);
    f.camera.possess(rig);
    return f;
  }

  it("casts from the Camera component at the end of its Spring Arm, along the arm, as Play draws it", () => {
    const f = armRig();
    // The middle of a 200 x 100 view looks straight down the arm.
    f.cursor.x = 100;
    f.cursor.y = 50;
    const result = f.camera.projectCursorToScene();
    // The socket is 9 m behind the pivot along the arm: up 9 sin 18 and back 9 cos 18.
    const eye = { x: 0, y: 5 + 9 * SIN18, z: -9 * COS18 };
    const forward = { x: 0, y: -SIN18, z: COS18 };
    expect(result.worldDirection.x).toBeCloseTo(forward.x, 9);
    expect(result.worldDirection.y).toBeCloseTo(forward.y, 9);
    expect(result.worldDirection.z).toBeCloseTo(forward.z, 9);
    const [trace] = f.traces as Array<{ start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }>;
    expect(trace!.start.x).toBeCloseTo(eye.x + 0.1 * forward.x, 9);
    expect(trace!.start.y).toBeCloseTo(eye.y + 0.1 * forward.y, 9);
    expect(trace!.start.z).toBeCloseTo(eye.z + 0.1 * forward.z, 9);
    expect(trace!.end.y).toBeCloseTo(eye.y + 100 * forward.y, 6);
    expect(trace!.end.z).toBeCloseTo(eye.z + 100 * forward.z, 6);
  });

  /** A view Play drew: 3 m left of where the arm would put the lens (its lag), looking along +Z, framing 2:1. */
  const drawn = (slotId: number) => ({
    slotId, position: { x: -3, y: 2, z: -6 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
    projection: "perspective" as const, scaleX: 0.5, scaleY: 1, offsetX: 0, offsetY: 0, near: 0.5, far: 50,
  });

  it("casts through the view Play drew while it is the possessed camera's", () => {
    const f = armRig();
    f.camera.setDrawnView(drawn(f.slots.actorSlot(f.world.findActor("rig")!)!));
    // Three quarters across and a quarter down a 200 x 100 view: ndc (0.5, 0.5), so x = 0.5 / 0.5 and y = 0.5 per metre ahead.
    f.cursor.x = 150;
    f.cursor.y = 25;
    const result = f.camera.projectCursorToScene();
    const length = Math.hypot(1, 0.5, 1);
    expect(result.worldDirection.x).toBeCloseTo(1 / length, 9);
    expect(result.worldDirection.y).toBeCloseTo(0.5 / length, 9);
    expect(result.worldDirection.z).toBeCloseTo(1 / length, 9);
    const [trace] = f.traces as Array<{ start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }>;
    expect(trace).toEqual({
      start: { x: expect.closeTo(-2.5, 9), y: expect.closeTo(2.25, 9), z: expect.closeTo(-5.5, 9) },
      end: { x: expect.closeTo(47, 6), y: expect.closeTo(27, 6), z: expect.closeTo(44, 6) },
    });
  });

  it("ignores a drawn view of another camera, and forgets one when its slot is released", () => {
    const f = armRig();
    const slotId = f.slots.actorSlot(f.world.findActor("rig")!)!;
    f.cursor.x = 100;
    f.cursor.y = 50;
    // Drawn before this camera was possessed: the arm's own pose answers.
    f.camera.setDrawnView(drawn(slotId + 1));
    expect(f.camera.projectCursorToScene().worldDirection.y).toBeCloseTo(-SIN18, 9);
    f.camera.setDrawnView(drawn(slotId));
    expect(f.camera.projectCursorToScene().worldDirection).toEqual({ x: 0, y: 0, z: 1 });
    // The slot's next owner is not drawn yet.
    f.camera.releaseSlot(slotId);
    f.camera.possess(f.world.findActor("rig"));
    expect(f.camera.projectCursorToScene().worldDirection.y).toBeCloseTo(-SIN18, 9);
  });
});

describe("RuntimeCamera cursor projection through the Layer Camera", () => {
  it("casts along +Z through every Z-Order the 2D depth fit keeps apart, under the cursor in a 3D world", () => {
    const f = fixture({ canvas: { width: 160, height: 90 } });
    f.scene.settings.cameraBounds2D = { width: 16, height: 9 };
    f.world.createScene({ assetGuid: "scene", sceneName: "Main", cameraLocation: [10, 2] });
    // The cursor sits on the canvas's top-left corner: half the 16 × 9 view left of and above the camera at (10, 2).
    // The camera sits at Z-Order 50,000; the ray reaches Z-Order 1,000,000 behind it and -1,000,000 ahead.
    const result = f.camera.projectCursorToScene();
    expect(f.traces).toEqual([{ start: { x: 2, y: 6.5, z: -1_000_000 }, end: { x: 2, y: 6.5, z: 1_000_000 } }]);
    expect(result.worldDirection).toEqual({ x: 0, y: 0, z: 1 });
    // The view Project Cursor to Scene casts through spans the same depths.
    const ray = f.camera.viewRay({ x: 0, y: 0 });
    expect([ray.origin.z, ray.end.z]).toEqual([-1_000_000, 1_000_000]);
  });

  it("projects through the pixel-matched view the renderer draws, over the extended output", () => {
    // 640 x 360 extended to 854 x 360 design pixels (a 21:9 window), shown at 1708 x 720 CSS pixels.
    const pixelMatched = { design: { width: 640, height: 360 }, output: { width: 854, height: 360 }, pixelsPerUnit: 100 };
    const f = fixture({ physicsKind: "2d", canvas: { width: 1708, height: 720 }, pixelMatched });
    f.scene.settings.cameraBounds2D = { width: 6.4, height: 3.6 };
    f.world.createScene({ assetGuid: "scene", sceneName: "Main", cameraLocation: [0, 0] });
    // One texel per design pixel: the top-left corner is 4.27 units left of and 1.8 above the camera.
    f.camera.projectCursorToScene();
    expect(f.overlaps).toEqual([{ x: expect.closeTo(-4.27, 9), y: expect.closeTo(1.8, 9), z: 0 }]);
    // An Orthographic Size of 1 frames two design pixels per texel: half of 3.6 units.
    expect(f.camera.orthographicHalfHeight(1)).toBeCloseTo(0.9, 9);
    expect(fixture().camera.orthographicHalfHeight(1)).toBe(1);
  });

  it("reports the design area's half-height for Get Orthographic Size, the same whether the output extends or not", () => {
    // 640 x 360 Pixelated in a 1024 x 768 window extends to 1024 x 768 design pixels: taller than the design.
    const pixelMatched = { design: { width: 640, height: 360 }, output: { width: 1024, height: 768 }, pixelsPerUnit: 100 };
    const f = fixture({ pixelMatched });
    expect(f.camera.orthographicHalfHeight(1.8)).toBeCloseTo(3.84, 9);
    expect(f.camera.designHalfHeight(1.8)).toBeCloseTo(1.8, 9);
    // Setting what Get reported keeps the ratio.
    expect(f.camera.designHalfHeight(f.camera.designHalfHeight(1))).toBeCloseTo(0.9, 9);
  });

  it("answers with the colliders under the cursor in a 2D world", () => {
    const f = fixture({ physicsKind: "2d", canvas: { width: 160, height: 90 } });
    f.scene.settings.cameraBounds2D = { width: 16, height: 9 };
    f.world.createScene({ assetGuid: "scene", sceneName: "Main", cameraLocation: [0, 0] });
    const result = f.camera.projectCursorToScene();
    expect(f.overlaps).toEqual([{ x: -8, y: 4.5, z: 0 }]);
    expect(f.traces).toEqual([]);
    expect(result).toMatchObject({ hit: true, actorId: "box", bodyId: 7, location: { x: -8, y: 4.5, z: 0 } });
  });
});

describe("RuntimeCamera cursor projection through a perspective camera over a 2D world", () => {
  it("hits where the ray crosses the 2D plane, and misses when it never does", () => {
    const f = fixture({ canvas: { width: 100, height: 100 }, physicsKind: "2d" });
    const actor = f.spawn("cam");
    actor.transform.position = { x: 0, y: 0, z: -1000 };
    f.camera.possess(actor);
    f.cursor.x = 100;
    f.cursor.y = 50;
    // The view's right edge, 30 degrees off its axis with the default 60 degree field of view.
    const result = f.camera.projectCursorToScene();
    expect(result.location!.x).toBeCloseTo(1000 * Math.tan(Math.PI / 6), 3);
    expect(result).toMatchObject({ hit: true, actorId: "box" });

    actor.transform.rotation = { x: 0, y: 1, z: 0, w: 0 };
    expect(f.camera.projectCursorToScene()).toMatchObject({ hit: false, actorId: null, distance: 0 });
    expect(f.overlaps).toHaveLength(1);
  });
});

describe("RuntimeCamera cursor projection through an orthographic camera in a 2D Scene", () => {
  function orthographic(viewportMode: "2d" | "3d", physicsKind: PhysicsWorldKind = "3d") {
    const f = fixture({ canvas: { width: 200, height: 100 }, physicsKind });
    f.scene.viewportMode = viewportMode;
    const actor = f.world.createActor({ guid: "cam", classId: "Actor" });
    actor.transform.position = { x: 0, y: 0, z: -1200 };
    actor.attachComponent(f.world.createComponent({
      guid: "cam-camera", classId: "CameraComponent", variables: { projectionMode: "orthographic", orthographicSize: 500, nearClip: 50, farClip: 60 },
    }));
    f.world.spawnActorNow(actor);
    f.slots.allocate(actor);
    f.camera.possess(actor);
    f.cursor.x = 100;
    f.cursor.y = 50;
    return { ...f, slotId: f.slots.actorSlot(actor)! };
  }
  const traced = (f: ReturnType<typeof orthographic>) =>
    (f.traces as Array<{ start: { z: number }; end: { z: number } }>).map(({ start, end }) => [start.z, end.z]);

  it("reaches every Z-Order the depth fit keeps apart, whatever its clip planes or the planes Play drew with", () => {
    const f = orthographic("2d");
    f.camera.projectCursorToScene();
    // A view Play drew with fitted planes: its near plane lies behind the camera.
    f.camera.setDrawnView({
      slotId: f.slotId, position: { x: 0, y: 0, z: -1200 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      projection: "orthographic", scaleX: 0.001, scaleY: 0.002, offsetX: 0, offsetY: 0, near: -9000, far: 3000,
    });
    f.camera.projectCursorToScene();
    expect(traced(f)).toEqual([[-1_000_000, 1_000_000], [-1_000_000, 1_000_000]]);
  });

  it("answers with the colliders under the cursor in a 2D world, where a ray along Z has no length", () => {
    const f = orthographic("2d", "2d");
    f.cursor.x = 150;
    const result = f.camera.projectCursorToScene();
    // 200 x 100 pixels show 2000 x 1000 units.
    expect(f.overlaps).toHaveLength(1);
    expect((f.overlaps[0] as { x: number }).x).toBeCloseTo(500);
    expect((f.overlaps[0] as { y: number; z: number })).toMatchObject({ y: expect.closeTo(0, 6), z: 0 });
    expect(f.traces).toEqual([]);
    expect(result).toMatchObject({ hit: true, actorId: "box", location: { x: expect.closeTo(500, 6), z: 0 }, normal: { x: 0, y: 0, z: -1 }, worldDirection: { z: 1 } });
    expect(result.distance).toBeCloseTo(-result.worldOrigin.z);
  });

  it("keeps its clip planes in a 3D Scene", () => {
    const f = orthographic("3d");
    f.camera.projectCursorToScene();
    expect(traced(f)).toEqual([[-1150, -1140]]);
  });
});

describe("RuntimeCamera Layer Component projection", () => {
  it("projects through the same view Project Cursor to Scene casts through, the Layer Camera included", () => {
    const f = fixture({ canvas: { width: 200, height: 100 } });
    f.cursor.x = 150;
    f.cursor.y = 20;
    f.camera.projectCursorToScene();
    const traced = f.traces.at(-1)!.start as { x: number; y: number };
    const ray = f.camera.viewRay(f.cursor);
    expect(ray.origin.x).toBeCloseTo(traced.x);
    expect(ray.origin.y).toBeCloseTo(traced.y);
    expect(ray.direction).toEqual({ x: 0, y: 0, z: 1 });
  });

  const layerFixture = (space: "world" | "screen", traceHit?: { distance: number; actorId: string }) => {
    const f = fixture({ canvas: { width: 100, height: 100 } });
    const camera = f.spawn("eye");
    f.camera.possess(camera);
    const sign = f.spawn("sign", { camera: false });
    sign.transform.position.z = 500;
    const component = f.world.createComponent({ guid: "sign-layer", classId: "LayerComponent" });
    for (const [key, value] of Object.entries({ space, drawSize: [400, 200], pixelsPerUnit: 1, layerActorClassId: "Badge" })) component.setVariable(key, value);
    sign.attachComponent(component);
    const layer = f.world.createSceneLayer({ assetGuid: "", zOrder: 0, ownerComponent: component });
    return { ...f, component, layer, traceHit };
  };

  it("lands a World component's cursor ray on its quad, in layer units and design pixels", () => {
    const f = layerFixture("world");
    f.cursor.x = 50;
    f.cursor.y = 50;
    const hit = f.camera.projectCursorToLayerComponent(f.component, f.layer);
    expect(hit.hit).toBe(true);
    expect(hit.layerLocation).toEqual({ x: 0, y: 0 });
    expect(hit.canvasPosition).toEqual({ x: 200, y: 100 });
    // From the ray's start on the near clip plane (10 cm).
    expect(hit.distance).toBeCloseTo(490);
    // Off the quad, and without a hosted layer.
    f.cursor.x = 5;
    expect(f.camera.projectCursorToLayerComponent(f.component, f.layer).hit).toBe(false);
    f.cursor.x = 50;
    expect(f.camera.projectCursorToLayerComponent(f.component, null).hit).toBe(false);
  });

  it("places a Screen component's canvas at its projection, one design pixel per output design pixel", () => {
    const f = layerFixture("screen");
    f.cursor.x = 50;
    f.cursor.y = 50;
    const centre = f.camera.projectCursorToLayerComponent(f.component, f.layer);
    expect(centre.hit).toBe(true);
    expect(centre.canvasPosition.x).toBeCloseTo(200);
    expect(centre.canvasPosition.y).toBeCloseTo(100);
    // The 100 px canvas shows 1080 design pixels: the 400 px wide canvas spans 37 px, so 30 px right is off it.
    f.cursor.x = 80;
    expect(f.camera.projectCursorToLayerComponent(f.component, f.layer).hit).toBe(false);
    f.cursor.x = 60;
    expect(f.camera.projectCursorToLayerComponent(f.component, f.layer).canvasPosition.x).toBeCloseTo(200 + 10 * 1080 / 100);
  });

  it("finds a Screen component in a 2D view though its Z-Order puts it past the camera", () => {
    const f = layerFixture("screen");
    // Back to the Layer Camera, which stands 50,000 units in front of the plane.
    f.camera.possess(null);
    f.component.owner!.transform.position.z = -60_000;
    f.cursor.x = 50;
    f.cursor.y = 50;
    expect(f.camera.projectCursorToLayerComponent(f.component, f.layer)).toMatchObject({ hit: true, canvasPosition: { x: 200, y: 100 } });
  });

  it.each(["world", "screen"] as const)("counts a %s component's Max Draw Distance along the plane in a 2D view", (space) => {
    const f = layerFixture(space);
    // The Layer Camera, 50,000 units in front of the plane, with the component under the cursor at the view's centre.
    f.camera.possess(null);
    f.component.setVariable("maxDrawDistance", 300);
    f.cursor.x = 50;
    f.cursor.y = 50;
    const hit = () => f.camera.projectCursorToLayerComponent(f.component, f.layer).hit;
    expect(hit()).toBe(true);
    // Its centre moves out of range as its left edge stays under the cursor.
    f.component.setVariable("drawSize", [1000, 200]);
    f.component.setVariable("pivot", [0, 0.5]);
    f.component.owner!.transform.position.x = space === "world" ? -10 : -400;
    expect(hit()).toBe(false);
    f.component.setVariable("maxDrawDistance", 0);
    expect(hit()).toBe(true);
  });

  it("reads Layer Location through the content's Layer Camera, as clicks land, and Canvas Position on the canvas", () => {
    const f = layerFixture("screen");
    f.cursor.x = 60;
    f.cursor.y = 50;
    f.layer.camera.state = { x: 5, y: 7, rotation: 90, zoom: 2 };
    const { layerLocation, canvasPosition } = f.camera.projectCursorToLayerComponent(f.component, f.layer);
    // 1.08 layer units right of the canvas's centre: half as far at zoom 2, turned up by the camera's quarter turn.
    expect(layerLocation.x).toBeCloseTo(5);
    expect(layerLocation.y).toBeCloseTo(7.54);
    expect(canvasPosition.x).toBeCloseTo(308);
    expect(f.camera.projectCursorToSceneLayer(f.layer.guid).worldOrigin).toMatchObject({ x: expect.closeTo(5), y: expect.closeTo(7.54) });
  });

  it.each([
    // 10 px right of the centre: 57.7 of the 577 units the 60° view shows at 500 units, or 108 of 1080 design pixels.
    // The 400 wide canvas is 4 layer units.
    ["world", 0.577],
    ["screen", 1.08],
  ] as const)("casts Project Cursor to Scene from a %s component's content where the cursor is on its canvas", (space, x) => {
    const f = layerFixture(space);
    f.cursor.x = 60;
    f.cursor.y = 50;
    const hit = f.camera.projectCursorToSceneLayer(f.layer.guid);
    expect(hit).toMatchObject({ hit: true, actorId: "button", location: { x: expect.closeTo(x, 2), y: expect.closeTo(0, 6) }, worldOrigin: { x: expect.closeTo(x, 2) } });
    expect(f.overlaps).toHaveLength(1);
    // Off the panel it meets nothing, though the content has a collider there.
    f.cursor.x = 99;
    expect(f.camera.projectCursorToSceneLayer(f.layer.guid)).toMatchObject({ hit: false, location: null, worldDirection: { x: 0, y: 0, z: 0 } });
    expect(f.overlaps).toHaveLength(1);
  });

  it.each(["world", "screen"] as const)("misses a %s component while it or its actor is hidden", (space) => {
    const f = layerFixture(space);
    f.cursor.x = 50;
    f.cursor.y = 50;
    const hit = () => f.camera.projectCursorToLayerComponent(f.component, f.layer).hit;
    for (const target of [f.component, f.component.owner!]) {
      expect(hit()).toBe(true);
      target.setVariable("visible", false);
      expect(hit()).toBe(false);
      target.setVariable("visible", true);
    }
    expect(hit()).toBe(true);
  });
});
