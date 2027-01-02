import { expect, it, vi } from "vitest";
import { createActor, createDefaultScene, identitySerializedTransform, parsePortalProperties } from "@haptic/core";
import { createInProcessRuntime } from "./driver";

const placed = vi.hoisted(() => ({ portals: 0, boxes: 0 }));
vi.mock("@haptic/core", async (original) => {
  const core = await original<typeof import("@haptic/core")>();
  return {
    ...core,
    portalFrame: (...args: Parameters<typeof core.portalFrame>) => { placed.portals++; return core.portalFrame(...args); },
    sceneStreamingDistance: (...args: Parameters<typeof core.sceneStreamingDistance>) => { placed.boxes++; return core.sceneStreamingDistance(...args); },
  };
});

it("places every Portal once a frame and compares each exit with each Scene's bounds once, with Auto Load on", async () => {
  const at = (x: number) => ({ ...identitySerializedTransform(), position: [x, 0, 0] as [number, number, number] });
  const rooms = [0, 1, 2].map((index) => createActor(`room-${index}`, "Room", { classId: "SceneStreamingActor", transform: at(50_000 + index * 5000), components: [
    { id: `stream-${index}`, classId: "SceneStreamingComponent", properties: { sceneGuid: "room", autoLoad: true } }] }));
  const portals = [0, 1, 2, 3].map((index) => createActor(`portal-${index}`, "Portal", { transform: at(index * 1000), components: [{ id: `surface-${index}`, classId: "PortalComponent", properties: {
    ...parsePortalProperties({}), linkTo: { $sceneValue: "reference", actorId: `portal-${(index + 1) % 4}`, componentId: `surface-${(index + 1) % 4}` } } }] }));
  const camera = createActor("player", "Player", { transform: at(-9000), components: [{ id: "camera", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }] });
  const main = createDefaultScene();
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "main", sceneLibrary: { room: { ...createDefaultScene(), actors: [] } },
    playScene: { ...main, actors: [camera, ...portals, ...rooms], settings: { ...main.settings, defaultCameraActorId: null } } });
  try {
    await runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    placed.portals = placed.boxes = 0;
    for (let tick = 0; tick < 10; tick++) runtime.tick();
    // Each box is compared with the four exits, and once with the player.
    expect(placed).toEqual({ portals: 10 * 4, boxes: 10 * 3 * (4 + 1) });
  } finally { runtime.stop(); }
});
