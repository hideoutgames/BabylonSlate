import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import { snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import { createInProcessRuntime } from "./driver";
import { createSceneSnapshotDelivery } from "./scene-snapshot-delivery";

describe("Scene batch snapshot delivery", () => {
  it("publishes streamed poses before readiness and drops stale instances without affecting siblings", () => {
    let available = false;
    const sent: CommandMessage[] = [];
    let snapshots = 0;
    const delivery = createSceneSnapshotDelivery({ publishSnapshot: () => { if (available) snapshots++; return available; }, send: (command) => sent.push(command) });
    delivery.receive({ type: "sceneStreamRealized", actorGuid: "left", streamLoadId: 1, slotIds: [3] });
    delivery.receive({ type: "sceneStreamRealized", actorGuid: "right", streamLoadId: 2, slotIds: [4] });
    delivery.receive({ type: "sceneStreamRemoved", actorGuid: "left", streamLoadId: 1 });
    expect(sent).toEqual([]);
    available = true;
    delivery.flush();
    expect(snapshots).toBe(1);
    expect(sent).toEqual([{ type: "sceneStreamRealized", actorGuid: "right", streamLoadId: 2, slotIds: [4] }]);
  });
  it("retains independent layer markers across a world change and drops only a removed layer", () => {
    let available = false;
    const sent: CommandMessage[] = [];
    const delivery = createSceneSnapshotDelivery({ publishSnapshot: () => available, send: (command) => sent.push(command) });
    delivery.receive({ type: "sceneLayerRealized", layerId: "retained", layerLoadId: 1 });
    delivery.receive({ type: "sceneLayerRealized", layerId: "removed", layerLoadId: 2 });
    delivery.receive({ type: "sceneRealized", sceneAssetGuid: "old", sceneLoadId: 1 });
    delivery.receive({ type: "sceneLoading", sceneAssetGuid: "new", sceneLoadId: 2 });
    delivery.receive({ type: "sceneLayerRemove", layerId: "removed" });
    available = true;
    delivery.flush();
    expect(sent).toEqual([{ type: "sceneLayerRealized", layerId: "retained", layerLoadId: 1 }]);
  });
  it("keeps a Layer Component's layer marker through Clear Scene Layers and drops the others", async () => {
    let available = false;
    const sent: CommandMessage[] = [];
    const received: CommandMessage[] = [];
    const delivery = createSceneSnapshotDelivery({ publishSnapshot: () => available, send: (command) => sent.push(command) });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sceneLayerLibrary: { hud: createDefaultSceneLayer() },
      playScene: { ...createDefaultScene(), actors: [createActor("enemy", "Enemy", {
        components: [{ id: "bar", classId: "LayerComponent", properties: { layerAssetGuid: "hud", drawSize: [100, 20] } }] })] },
      onCommand: (command) => { received.push(command); delivery.receive(command); } });
    try {
      await runtime.realizePlayWorld();
      runtime.start();
      const loose = runtime.createSceneLayer("hud")!;
      const hosted = runtime.getWorld().getSceneLayers().find((layer) => layer.ownerComponent)!;
      expect(received.flatMap((command) => command.type === "sceneLayerRealized" ? [command.layerId] : [])).toEqual([hosted.guid, loose.guid]);
      runtime.clearSceneLayers();
      expect(runtime.getWorld().getSceneLayers()).toEqual([hosted]);
      // A clear alone, with no removal before it, drops a layer nothing hosts.
      delivery.receive({ type: "sceneLayerRealized", layerId: "loose", layerLoadId: 9 });
      delivery.receive({ type: "sceneLayerClear" });
      available = true;
      delivery.flush();
      expect(sent.flatMap((command) => command.type === "sceneLayerRealized" ? [command.layerId] : [])).toEqual([hosted.guid]);
      // Its component removing it still drops a marker that waits.
      available = false;
      delivery.receive({ type: "sceneLayerRealized", layerId: hosted.guid, layerLoadId: 10 });
      delivery.receive({ type: "sceneLayerRemove", layerId: hosted.guid });
      available = true;
      delivery.flush();
      expect(sent.filter((command) => command.type === "sceneLayerRealized")).toHaveLength(1);
    } finally { runtime.stop(); }
  });
  it("holds the batch until a resized transport accepts the complete authored pose", async () => {
    const events: Array<string | number> = [];
    let capacityAcknowledged = false;
    const snapshot = new Float32Array(snapshotFloatCount(8));
    const delivery = createSceneSnapshotDelivery({
      publishSnapshot: () => {
        if (!capacityAcknowledged || !runtime.copySnapshot(snapshot)) return false;
        events.push(readActorSlot(snapshot, 0).position.x);
        return true;
      },
      send: (command) => events.push(command.type),
    });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, cooperativeSceneLoading: true,
      maxActors: 1, playSceneGuid: "scene", deferSceneModelsReady: true,
      playScene: { ...createDefaultScene(), actors: [createActor("actor", "Actor", {
        transform: { position: [17, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      }), createActor("other", "Other")] },
      onCommand: (command) => { if (!delivery.receive(command)) events.push(command.type); },
    });
    try {
      await runtime.realizePlayWorld();
      expect(events).toContain("snapshotLayout");
      expect(events).not.toContain("sceneRealized");
      capacityAcknowledged = true;
      delivery.flush();
      expect(events.slice(-2)).toEqual([17, "sceneRealized"]);
      delivery.flush();
      expect(events.filter((entry) => entry === "sceneRealized")).toHaveLength(1);
    } finally { runtime.stop(); }
  });

  it.each(["sceneLoading", "activeScene", "Stop"] as const)("discards an undelivered marker on %s", (action) => {
    let available = false;
    const sent: CommandMessage[] = [];
    const delivery = createSceneSnapshotDelivery({ publishSnapshot: () => available, send: (command) => sent.push(command) });
    delivery.receive({ type: "sceneRealized", sceneAssetGuid: "same", sceneLoadId: 1 });
    if (action === "Stop") delivery.reset();
    else delivery.receive({ type: action, sceneAssetGuid: "same", sceneLoadId: 2 });
    available = true;
    delivery.flush();
    expect(sent).toEqual([]);
    delivery.receive({ type: "sceneRealized", sceneAssetGuid: "same", sceneLoadId: 2 });
    expect(sent).toEqual([{ type: "sceneRealized", sceneAssetGuid: "same", sceneLoadId: 2 }]);
  });
});
