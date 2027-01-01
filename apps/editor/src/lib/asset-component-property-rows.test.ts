import { describe, expect, it, vi } from "vitest";
import type { SerializedComponent } from "@haptic/core";
import { hasOwnValue, resetRow, type PropertyRow } from "@haptic/editor-kit";
import { animationGraphPropertyRows, codeComponentPropertyRows, particlePropertyRows } from "./asset-component-property-rows";
import { pickRequestAssets, pickRequestTakes, type AssetPickRequest, type ComponentPropertyContext, type ComponentPropertyUpdate } from "./component-property-row-helpers";
import { componentPropertySections } from "./component-property-rows";

const context: ComponentPropertyContext = {
  sortingLayers: ["Default"],
  collisionLayers: [],
  assetLabel: () => undefined,
  physicsWorld: "3d",
  onPickAsset: () => {},
};

function particle(properties: Record<string, unknown>): SerializedComponent {
  return { id: "sparks", classId: "ParticleComponent", properties } as SerializedComponent;
}

const retriggerRow = (rows: PropertyRow[]) =>
  rows.find((row) => row.label === "Retrigger") as Extract<PropertyRow, { kind: "enum" }> | undefined;

describe("Particle component rows", () => {
  it("offer Retrigger as Overlap or Restart, reading Overlap for a missing or unknown value", () => {
    const update = vi.fn();
    for (const value of [undefined, "sideways"]) {
      const row = retriggerRow(particlePropertyRows("actor", particle({ retrigger: value }), update, context))!;
      expect(row.value).toBe("overlap");
      expect(row.options).toEqual([{ value: "overlap", label: "Overlap" }, { value: "restart", label: "Restart" }]);
    }
    const row = retriggerRow(particlePropertyRows("actor", particle({ retrigger: "restart" }), update, context))!;
    expect(row.value).toBe("restart");
    row.onChange("overlap");
    expect(update).toHaveBeenCalledWith("retrigger", "overlap");
    // The generic rows below never list it a second time.
    expect(particlePropertyRows("actor", particle({ retrigger: "restart" }), update, context)
      .filter((entry) => entry.id.endsWith("retrigger"))).toHaveLength(1);
  });
});

describe("Animation Graph component rows", () => {
  const assets: Record<string, { type: string; payload: Record<string, unknown> }> = {
    "knight-graph": { type: "AnimationGraph3D", payload: { skeletonGuid: "knight-rig" } },
    "robot-graph": { type: "AnimationGraph2D", payload: { skeletonGuid: null } },
    knight: { type: "Model", payload: { materialSlots: [], skeletonGuid: "knight-rig" } },
    crate: { type: "Model", payload: { materialSlots: [], skeletonGuid: null } },
  };
  const status = (graphGuid: string, modelGuid: string) => {
    const actorContext: ComponentPropertyContext = {
      ...context,
      assetType: (guid) => (guid ? assets[guid]?.type : undefined),
      assetPayload: (guid) => assets[guid]?.payload,
      actorComponents: () => [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: modelGuid } } as SerializedComponent],
    };
    const component = { id: "anim", classId: "AnimationGraphComponent", properties: { graphGuid } } as SerializedComponent;
    return animationGraphPropertyRows("actor", component, vi.fn(), actorContext)[0]!.status;
  };

  it("say when a 3D graph's Skeleton is not the one the actor's Model is on", () => {
    expect(status("knight-graph", "knight")).toBeUndefined();
    expect(status("knight-graph", "crate")).toMatch(/Skeleton differs/);
    // A 2D graph has no Skeleton to compare.
    expect(status("robot-graph", "crate")).toBeUndefined();
  });
});

describe("Code Component rows", () => {
  // Spin is an Actor Component class, Door an Actor class; Spin was reparented under Door later in `moved`.
  const ancestries: Record<string, string[]> = {
    spin: ["Spin", "ActorComponent", "Object"],
    door: ["Door", "Actor", "Object"],
    moved: ["Moved", "Door", "Actor", "Object"],
  };
  const codeContext = (onPickAsset: (request: AssetPickRequest) => void): ComponentPropertyContext => ({
    ...context,
    assetLabel: (guid) => (guid ? guid[0]!.toUpperCase() + guid.slice(1) : undefined),
    assetType: () => "Code",
    classAncestry: (guid) => ancestries[guid] ?? [],
    onPickAsset,
  });
  const codeRow = (codeGuid: string | null, onPick: (request: AssetPickRequest) => void = () => {}) => {
    const component = { id: "code", classId: "CodeComponent", properties: { codeGuid } } as SerializedComponent;
    return codeComponentPropertyRows("actor", component, vi.fn(), codeContext(onPick))[0] as Extract<PropertyRow, { kind: "asset" }>;
  };

  it("offer only Code assets whose class is an Actor Component in the picker", () => {
    let request: AssetPickRequest | null = null;
    codeRow(null, (next) => { request = next; }).onPick!();
    const offered = pickRequestAssets(request, [{ guid: "spin" }, { guid: "door" }, { guid: "moved" }]);
    expect(offered.map((asset) => asset.guid)).toEqual(["spin"]);
    expect(pickRequestTakes(request, "door")).toBe(false);
    expect(pickRequestTakes(request, null)).toBe(true);
  });

  it("list the class's fields by their ids, whatever name they show, and nothing that has none", () => {
    const update = vi.fn();
    const rows = codeComponentPropertyRows("actor", { id: "code", classId: "CodeComponent", properties: { codeGuid: "spin" }, parentId: null, variables: { "code:maxHP": 66 } }, update, {
      ...codeContext(() => {}),
      assetPayload: () => ({ variables: [{ id: "code:maxHP", name: "Shown Max HP", typeId: "float", defaultValue: 10 }, { name: "maxHP", typeId: "float", defaultValue: 1 }] }),
    } as ComponentPropertyContext).slice(1);
    expect(rows.map((row) => [row.label, (row as { value?: unknown }).value])).toEqual([["Shown Max HP", 66]]);
    (rows[0] as Extract<PropertyRow, { kind: "number" }>).onChange(70);
    expect(update).toHaveBeenLastCalledWith("var:code:maxHP", 70);
  });

  describe("with a speed field of 10 in the code", () => {
    const speedContext: ComponentPropertyContext = {
      ...codeContext(() => {}),
      assetPayload: () => ({ variables: [{ id: "code:speed", name: "speed", typeId: "float", defaultValue: 10 }] }),
    } as ComponentPropertyContext;
    const component = (speed?: number): SerializedComponent => ({ id: "code", classId: "CodeComponent", properties: { codeGuid: "spin" }, parentId: null,
      ...(speed === undefined ? {} : { variables: { "code:speed": speed } }) });
    const speed = (own: SerializedComponent, template?: SerializedComponent, update: ComponentPropertyUpdate = () => {}) =>
      componentPropertySections("actor", own, update, speedContext, template).own.find((row) => row.id.endsWith("-speed")) as Extract<PropertyRow, { kind: "number" }>;

    it("follow the code's value, and remove their own on Reset even when it is the code's", () => {
      expect(hasOwnValue(speed(component()))).toBe(false);
      for (const value of [10, 25]) {
        const update = vi.fn();
        const row = speed(component(value), undefined, update);
        expect([row.inherits, row.value, hasOwnValue(row)]).toEqual([true, value, true]);
        resetRow(row);
        expect(update).toHaveBeenLastCalledWith("var:code:speed", undefined);
      }
    });

    it("follow the Class's component on a placed copy, not the copy itself", () => {
      expect(hasOwnValue(speed(component(40), component(40)))).toBe(false);
      for (const [template, stored] of [[component(40), 40], [component(), undefined]] as const) {
        const update = vi.fn();
        const row = speed(component(120), template, update);
        expect([row.value, row.defaultValue, hasOwnValue(row)]).toEqual([120, stored ?? 10, true]);
        resetRow(row);
        expect(update).toHaveBeenLastCalledWith("var:code:speed", stored, undefined);
      }
    });
  });

  it("flag a binding whose class stopped being an Actor Component, and keep it", () => {
    expect(codeRow("spin").error).toBeUndefined();
    const row = codeRow("moved");
    expect(row.value).toBe("moved");
    expect(row.error).toBe("Moved is not an Actor Component class, so it does not run on a Code Component.");
  });
});
