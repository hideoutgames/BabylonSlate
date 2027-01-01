import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import {
  collectOverridableEventRows,
  collectOverridableFunctionRows,
} from "./overridable-functions";
import { withEngineClassGraphs } from "./logic-graph-document";

describe("collectOverridableFunctionRows", () => {
  it("offers a Letter Effect Class the engine's Get Keys to override, and no other lineage", () => {
    const parents: Record<string, string> = { Wave: "RichText2DLetterEffect", Rise: "RichText2DAppearMode", Hero: "Actor" };
    const rows = (classId: string, graph?: SerializedGraph) => collectOverridableFunctionRows({
      classId, graph, parentOf: (id) => parents[id] ?? null, parentGraphs: withEngineClassGraphs({}),
    });
    expect(rows("Wave")).toEqual([{
      id: "function:RichText2DLetterEffect:Get Keys",
      kind: "function",
      name: "Get Keys",
      description: "Parent: Rich Text 2D Letter Effect",
      overwritten: false,
      pins: [
        { name: "exec", typeId: "exec", direction: "in" },
        { name: "then", typeId: "exec", direction: "out" },
        { name: "Keys", typeId: "string", direction: "out", container: "array" },
      ],
      overrides: { classId: "RichText2DLetterEffect", memberId: "engine:RichText2DLetterEffect:function:Get Keys" },
    }]);
    expect(rows("Wave", { nodes: [], edges: [], members: [{ id: "keys", kind: "function", name: "Get Keys" }] })[0]?.overwritten).toBe(true);
    expect(rows("Rise")).toEqual([]);
    expect(rows("Hero")).toEqual([]);
  });

  it("offers a Rich Text Decorator Class Get Tag and Decorate to override, and no other lineage", () => {
    const parents: Record<string, string> = { ItemTag: "RichText2DDecorator", Wave: "RichText2DLetterEffect", Hero: "Actor" };
    const rows = (classId: string) => collectOverridableFunctionRows({
      classId, parentOf: (id) => parents[id] ?? null, parentGraphs: withEngineClassGraphs({}),
    });
    const exec = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];
    expect(rows("ItemTag")).toEqual([
      {
        id: "function:RichText2DDecorator:Get Tag", kind: "function", name: "Get Tag",
        description: "Parent: Rich Text 2D Decorator", overwritten: false,
        pins: [...exec, { name: "Tag", typeId: "string", direction: "out" }],
        overrides: { classId: "RichText2DDecorator", memberId: "engine:RichText2DDecorator:function:Get Tag" },
      },
      {
        id: "function:RichText2DDecorator:Decorate", kind: "function", name: "Decorate",
        description: "Parent: Rich Text 2D Decorator", overwritten: false,
        pins: [...exec,
          { name: "Value", typeId: "string", direction: "in" },
          { name: "Content", typeId: "string", direction: "in" },
          { name: "Component", typeId: "object", typeClassId: "2DRichTextComponent", direction: "in" },
          { name: "Markup", typeId: "string", direction: "out" },
        ],
        overrides: { classId: "RichText2DDecorator", memberId: "engine:RichText2DDecorator:function:Decorate" },
      },
    ]);
    expect(rows("Wave").map((row) => row.name)).toEqual(["Get Keys"]);
    expect(rows("Hero")).toEqual([]);
  });

  it("offers a Custom Easing Curve Class, and its children, the engine's Evaluate to override", () => {
    const parents: Record<string, string> = { Snap: "CustomEasingCurve", Snappier: "Snap" };
    const rows = (classId: string) => collectOverridableFunctionRows({
      classId, parentOf: (id) => parents[id] ?? null, parentGraphs: withEngineClassGraphs({}),
    });
    expect(rows("Snap")).toEqual([{
      id: "function:CustomEasingCurve:Evaluate",
      kind: "function",
      name: "Evaluate",
      description: "Parent: Custom Easing Curve",
      overwritten: false,
      pins: [
        { name: "exec", typeId: "exec", direction: "in" },
        { name: "then", typeId: "exec", direction: "out" },
        { name: "Alpha", typeId: "float", direction: "in" },
        { name: "Value", typeId: "float", direction: "out" },
      ],
      overrides: { classId: "CustomEasingCurve", memberId: "engine:CustomEasingCurve:function:Evaluate" },
    }]);
    expect(rows("Snappier").map((row) => row.name)).toEqual(["Evaluate"]);
  });

  it("lists interface methods and parent overridable functions", () => {
    const rows = collectOverridableFunctionRows({
      classId: "Hero",
      parentOf: (id) => {
        if (id === "Hero") return "Pawn";
        if (id === "Pawn") return "Actor";
        return null;
      },
      graph: {
        nodes: [],
        edges: [],
        members: [
          { id: "if-1", kind: "interface", name: "Damageable", assetGuid: "iface-1" },
          { id: "fn-1", kind: "function", name: "Jump", pins: [] },
        ],
      },
      parentGraphs: {
        Pawn: {
          nodes: [],
          edges: [],
          members: [
            {
              id: "fn-p",
              kind: "function",
              name: "Jump",
              overridable: true,
              pins: [{ name: "height", typeId: "float", direction: "in" }],
            },
            { id: "fn-q", kind: "function", name: "Dash", pins: [] },
          ],
        },
      },
      scriptInterfaces: [
        {
          guid: "iface-1",
          name: "Damageable",
          methods: [
            {
              id: "Apply Damage",
              name: "Apply Damage",
              pins: [{ name: "amount", typeId: "float", direction: "in" }],
            },
          ],
        },
      ],
    });
    const iface = rows.find((row) => row.kind === "interface");
    expect(iface).toMatchObject({
      name: "Apply Damage",
      description: "Interface: Damageable",
      overwritten: false,
    });
    expect(iface?.pins.some((pin) => pin.typeId === "exec")).toBe(true);
    const jump = rows.find((row) => row.name === "Jump");
    expect(jump).toMatchObject({
      kind: "function",
      overwritten: true,
      description: "Parent: Pawn",
    });
    expect(rows.some((row) => row.name === "Dash")).toBe(false);
  });

  it("fills an interface method only with a function that implements it", () => {
    const interfaceRow = (members: NonNullable<SerializedGraph["members"]>) =>
      collectOverridableFunctionRows({
        graph: {
          nodes: [],
          edges: [],
          members: [
            { id: "if-1", kind: "interface", name: "Damageable", assetGuid: "iface-1" },
            ...members,
          ],
        },
        scriptInterfaces: [{ guid: "iface-1", name: "Damageable", methods: [{ id: "Apply Damage", name: "Apply Damage" }] }],
      }).find((row) => row.kind === "interface");
    expect(interfaceRow([{ id: "fn-1", kind: "function", name: "Apply Damage", pins: [] }])?.overwritten).toBe(false);
    expect(interfaceRow([{
      id: "fn-1", kind: "function", name: "Apply Damage", pins: [],
      implementsInterface: { assetGuid: "iface-1", methodId: "Apply Damage" },
    }])?.overwritten).toBe(true);
  });
});

describe("collectOverridableEventRows", () => {
  it("does not list leftover EditorUtilityInterface editor events as overridable", () => {
    const rows = collectOverridableEventRows({
      assetType: "EditorUtilityInterface",
      parentClass: "Object",
      graph: { nodes: [], edges: [] },
    });
    expect(rows.some((row) => row.eventType === "flow.event.editorBeginPlay")).toBe(
      false,
    );
    expect(rows.some((row) => row.eventType === "flow.event.mouseEnter")).toBe(
      false,
    );
    expect(rows.some((row) => row.eventType === "flow.event.tick")).toBe(false);
  });

  it("lists parent custom events as overridable inherited rows", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Pawn",
      parentOf: (id) => {
        if (id === "Hero") return "Pawn";
        if (id === "Pawn") return "Actor";
        return null;
      },
      graph: { nodes: [], edges: [] },
      parentGraphs: {
        Pawn: {
          nodes: [
            {
              id: "p",
              type: "flow.event.custom",
              position: { x: 0, y: 0 },
              data: { name: "On Hit" },
            },
          ],
          edges: [],
        },
      },
    });
    expect(rows.find((row) => row.name === "On Hit")).toMatchObject({
      kind: "parent",
      description: "Parent: Pawn",
      overwritten: false,
      eventType: "flow.event.custom",
      parentClassId: "Pawn",
    });
  });

  it("lists Actor native events including On Actor Destroyed and greys ones already on the graph", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: {
        nodes: [
          {
            id: "begin",
            type: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            data: {},
          },
        ],
        edges: [],
      },
    });
    expect(rows.find((row) => row.eventType === "flow.event.beginPlay")).toMatchObject(
      {
        kind: "native",
        name: "Event Begin Play",
        overwritten: true,
      },
    );
    expect(rows.find((row) => row.eventType === "flow.event.tick")).toMatchObject({
      kind: "native",
      name: "Event Tick",
      overwritten: false,
    });
    expect(rows.find((row) => row.eventType === "flow.event.destroyed")).toMatchObject(
      {
        kind: "native",
        name: "Event On Actor Destroyed",
        overwritten: false,
      },
    );
    expect(rows.some((row) => row.eventType === "flow.event.mouseEnter")).toBe(
      false,
    );
  });

  it("does not list a deleted local custom event as overridable on the declaring class", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: { nodes: [], edges: [] },
    });
    expect(rows.some((row) => row.name === "On Hit")).toBe(false);
  });

  it("does not list overlay mouse events until a 2D Button is attached", () => {
    const empty = collectOverridableEventRows({
      classId: "Hud",
      parentClass: "SceneLayerActor",
      graph: { nodes: [], edges: [], components: [] },
    });
    expect(empty.some((row) => row.eventType === "flow.event.onClick")).toBe(
      false,
    );
    expect(
      empty.find((row) => row.eventType === "flow.event.beginPlay")
        ?.eventQualifier,
    ).toBeUndefined();

    const withButton = collectOverridableEventRows({
      classId: "Hud",
      parentClass: "SceneLayerActor",
      graph: {
        nodes: [],
        edges: [],
        components: [
          {
            id: "btn-1",
            classId: "2DButtonComponent",
            properties: {},
          },
        ],
      },
    });
    const click = withButton.find(
      (row) =>
        row.eventType === "flow.event.onClick" && row.componentId === "btn-1",
    );
    expect(click).toMatchObject({
      kind: "component",
      name: "Event On Click",
      eventQualifier: "2D Button",
      overwritten: false,
    });
  });

  it("lists one On Click row per attached 2D Button", () => {
    const rows = collectOverridableEventRows({
      classId: "Hud",
      parentClass: "SceneLayerActor",
      graph: {
        nodes: [
          {
            id: "click-1",
            type: "flow.event.onClick",
            position: { x: 0, y: 0 },
            data: { componentId: "btn-1" },
          },
        ],
        edges: [],
        components: [
          { id: "btn-1", classId: "2DButtonComponent", properties: {} },
          { id: "btn-2", classId: "2DButtonComponent", properties: {} },
        ],
      },
    });
    const clicks = rows.filter((row) => row.eventType === "flow.event.onClick");
    expect(clicks).toEqual([
      expect.objectContaining({
        componentId: "btn-1",
        eventQualifier: "2D Button",
        overwritten: true,
      }),
      expect.objectContaining({
        componentId: "btn-2",
        eventQualifier: "2D Button 2",
        overwritten: false,
      }),
    ]);
  });

  it("lists overlap events only when a collider is attached", () => {
    const without = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: { nodes: [], edges: [], components: [] },
    });
    expect(
      without.some((row) => row.eventType === "flow.event.beginOverlap"),
    ).toBe(false);

    const withCollider = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: {
        nodes: [],
        edges: [],
        components: [
          { id: "col-1", classId: "ColliderComponent", properties: {} },
        ],
      },
    });
    expect(
      withCollider.find(
        (row) =>
          row.eventType === "flow.event.beginOverlap" &&
          row.componentId === "col-1",
      ),
    ).toMatchObject({
      kind: "component",
      eventQualifier: "Collider",
    });
  });

  it("lists On Text Changed once per attached 3D Text", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: {
        nodes: [],
        edges: [],
        components: [
          { id: "text-a", classId: "Text3DComponent", properties: {} },
          { id: "text-b", classId: "Text3DComponent", properties: {} },
        ],
      },
    });
    const changed = rows.filter(
      (row) => row.eventType === "flow.event.textChanged",
    );
    expect(changed).toEqual([
      expect.objectContaining({
        componentId: "text-a",
        eventQualifier: "3D Text",
      }),
      expect.objectContaining({
        componentId: "text-b",
        eventQualifier: "3D Text 2",
      }),
    ]);
  });

  it("lists On Audio Finished once per attached AudioComponent", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: {
        nodes: [],
        edges: [],
        components: [
          { id: "audio-a", classId: "AudioComponent", properties: {} },
        ],
      },
    });
    const finished = rows.filter(
      (row) => row.eventType === "flow.event.audioFinished",
    );
    expect(finished).toEqual([
      expect.objectContaining({
        componentId: "audio-a",
        eventQualifier: "Audio",
      }),
    ]);
  });

  it("lists On Particles Finished once per attached ParticleComponent", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: {
        nodes: [],
        edges: [],
        components: [
          { id: "sparks", classId: "ParticleComponent", properties: {} },
          { id: "smoke", classId: "ParticleComponent", properties: {} },
        ],
      },
    });
    expect(rows.filter((row) => row.eventType === "flow.event.particlesFinished").map((row) => row.componentId))
      .toEqual(["sparks", "smoke"]);
  });

  it("lists custom events from an attached user component class", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Actor",
      graph: {
        nodes: [],
        edges: [],
        components: [
          { id: "comp-1", classId: "HealthComponent", properties: {} },
        ],
      },
      parentGraphs: {
        HealthComponent: {
          nodes: [
            {
              id: "e",
              type: "flow.event.custom",
              position: { x: 0, y: 0 },
              data: { name: "On Damaged" },
            },
          ],
          edges: [],
        },
      },
    });
    expect(
      rows.find(
        (row) => row.name === "On Damaged" && row.componentId === "comp-1",
      ),
    ).toMatchObject({
      kind: "component",
      eventType: "flow.event.custom",
      eventQualifier: "Health Component",
    });
  });

  it("still lists a parent custom event after the child deletes its override node", () => {
    const rows = collectOverridableEventRows({
      classId: "Hero",
      parentClass: "Pawn",
      parentOf: (id) => {
        if (id === "Hero") return "Pawn";
        if (id === "Pawn") return "Actor";
        return null;
      },
      graph: { nodes: [], edges: [] },
      parentGraphs: {
        Pawn: {
          nodes: [
            {
              id: "p",
              type: "flow.event.custom",
              position: { x: 0, y: 0 },
              data: { name: "On Hit" },
            },
          ],
          edges: [],
          members: [{ id: "p", kind: "event", name: "On Hit" }],
        },
      },
    });
    expect(rows.find((row) => row.name === "On Hit")).toMatchObject({
      kind: "parent",
      overwritten: false,
    });
  });
});
