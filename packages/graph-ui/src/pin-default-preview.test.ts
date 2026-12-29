import { describe, expect, it } from "vitest";
import type { SerializedPin } from "./graph-types";
import { pinDefaultPreview } from "./pin-default-preview";

function pin(
  partial: Pick<SerializedPin, "id" | "name" | "kind" | "direction" | "type">,
): SerializedPin {
  return partial;
}

const condition = pin({
  id: "condition",
  name: "condition",
  kind: "data",
  direction: "in",
  type: { kind: "bool" },
});

const message = pin({
  id: "message",
  name: "message",
  kind: "data",
  direction: "in",
  type: { kind: "string" },
});

const amount = pin({
  id: "a",
  name: "a",
  kind: "data",
  direction: "in",
  type: { kind: "float" },
});

const execIn = pin({
  id: "execIn",
  name: "exec",
  kind: "exec",
  direction: "in",
  type: { kind: "exec" },
});

const thenOut = pin({
  id: "then",
  name: "then",
  kind: "exec",
  direction: "out",
  type: { kind: "exec" },
});

const resultOut = pin({
  id: "result",
  name: "result",
  kind: "data",
  direction: "out",
  type: { kind: "float" },
});

describe("pinDefaultPreview", () => {
  it("retains typed Tag identities and hides them when connected", () => {
    const tag = { ...amount, type: { kind: "tag" } };
    const tags = { ...amount, type: { kind: "structRef", guid: "engine:TagContainer" } };
    expect(pinDefaultPreview(tag, { "default:a": 42 }, false)).toEqual({ kind: "tag", value: 42 });
    expect(pinDefaultPreview(tags, { "default:a": { Tags: [7, 42] } }, false))
      .toEqual({ kind: "tag-container", value: { Tags: [7, 42] } });
    expect(pinDefaultPreview(tag, { "default:a": 42 }, true)).toBeNull();
    expect(pinDefaultPreview(tags, {}, false)).toEqual({ kind: "tag-container", value: { Tags: [] } });
  });
  it("never presents a literal value for a writable-reference target", () => {
    expect(pinDefaultPreview({ ...amount, reference: "required" }, { a: 12 }, false)).toBeNull();
  });
  it("returns an unchecked bool when the pin has no authored default", () => {
    expect(pinDefaultPreview(condition, {}, false)).toEqual({
      kind: "bool",
      checked: false,
    });
  });

  it("returns a checked bool from default:name", () => {
    expect(
      pinDefaultPreview(condition, { "default:condition": true }, false),
    ).toEqual({ kind: "bool", checked: true });
  });

  it("prefers default:name over a colliding bare property", () => {
    expect(
      pinDefaultPreview(
        condition,
        { "default:condition": true, condition: false },
        false,
      ),
    ).toEqual({ kind: "bool", checked: true });
  });

  it("returns an empty string field when no default is authored", () => {
    expect(pinDefaultPreview(message, {}, false)).toEqual({
      kind: "string",
      text: "",
    });
  });

  it("returns the authored string default without truncating", () => {
    expect(
      pinDefaultPreview(
        message,
        { "default:message": "a very long hello world string" },
        false,
      ),
    ).toEqual({
      kind: "string",
      text: "a very long hello world string",
    });
  });

  it("leaves an input the node has its own value for blank until a value is typed, and shows the 0 of any other", () => {
    const own = { ...amount, blankWhenUnset: true };
    expect(pinDefaultPreview(own, {}, false)).toEqual({ kind: "float", text: "", unset: true });
    expect(pinDefaultPreview({ ...own, type: { kind: "vec2" } }, {}, false)).toEqual({ kind: "vec2", text: "", unset: true });
    expect(pinDefaultPreview(own, { "default:a": [0] }, false)).toEqual({ kind: "float", text: "0" });
  });

  it("returns a compact number field for float defaults", () => {
    expect(pinDefaultPreview(amount, {}, false)).toEqual({
      kind: "float",
      text: "0",
    });
    expect(pinDefaultPreview(amount, { "default:a": 1.5 }, false)).toEqual({
      kind: "float",
      text: "1.5",
    });
  });

  it("joins vector and rotator defaults into one comma-separated field", () => {
    const location = pin({
      id: "location",
      name: "location",
      kind: "data",
      direction: "in",
      type: { kind: "vec3" },
    });
    const rotation = pin({
      id: "rotation",
      name: "rotation",
      kind: "data",
      direction: "in",
      type: { kind: "rotator" },
    });
    expect(
      pinDefaultPreview(
        location,
        { "default:location": { x: 1, y: 2, z: 3 } },
        false,
      ),
    ).toEqual({ kind: "vec3", text: "1, 2, 3" });
    expect(
      pinDefaultPreview(
        rotation,
        { "default:rotation": { pitch: 10, yaw: 20, roll: 30 } },
        false,
      ),
    ).toEqual({ kind: "rotator", text: "10, 20, 30" });
    const orientation = pin({
      id: "orientation",
      name: "orientation",
      kind: "data",
      direction: "in",
      type: { kind: "quat" },
    });
    expect(
      pinDefaultPreview(
        orientation,
        { "default:orientation": [0, 0, 0, 1] },
        false,
      ),
    ).toEqual({ kind: "quat", text: "0, 0, 0, 1" });
  });

  it("returns an rgb swatch for color defaults", () => {
    const tint = pin({
      id: "tint",
      name: "tint",
      kind: "data",
      direction: "in",
      type: { kind: "color" },
    });
    expect(
      pinDefaultPreview(
        tint,
        { "default:tint": { x: 1, y: 0.5, z: 0, w: 1 } },
        false,
      ),
    ).toEqual({ kind: "color", rgb: "rgb(255, 128, 0)" });
  });

  it("shows None for a Class pin with no Class chosen or a cleared one, and the chosen Class otherwise", () => {
    const classPin = pin({
      id: "classId",
      name: "classId",
      kind: "data",
      direction: "in",
      type: { kind: "classRef", classId: "Actor" },
    });
    const none = { kind: "classRef", text: "None", placeholder: true };
    expect(pinDefaultPreview(classPin, {}, false)).toEqual(none);
    expect(pinDefaultPreview(classPin, { "default:classId": "" }, false)).toEqual(none);
    expect(pinDefaultPreview(classPin, { "default:classId": "Hero" }, false)).toEqual({ kind: "classRef", text: "Hero" });
  });

  it("shows the selected enum member with authored and catalog default precedence", () => {
    const enumPin: SerializedPin = {
      id: "mode-id",
      name: "mode",
      kind: "data",
      direction: "in",
      type: { kind: "enumRef", guid: "e1" },
      defaultValue: "walk",
    };
    expect(pinDefaultPreview(enumPin, { "default:mode-id": "runFast", "default:mode": "Idle" }, false, { e1: "Movement Mode" }))
      .toEqual({ kind: "enumRef", text: "runFast" });
    expect(pinDefaultPreview(enumPin, { "default:mode": "Idle" }, false))
      .toEqual({ kind: "enumRef", text: "walk" });
    expect(pinDefaultPreview(enumPin, {}, false))
      .toEqual({ kind: "enumRef", text: "walk" });
    expect(pinDefaultPreview(enumPin, { "default:mode-id": "" }, false))
      .toEqual({ kind: "enumRef", text: "" });
    expect(pinDefaultPreview({ ...enumPin, defaultValue: undefined }, {}, false, { e1: "Movement Mode" }))
      .toEqual({ kind: "enumRef", text: "" });
    expect(pinDefaultPreview(enumPin, { "default:mode-id": "Idle" }, true)).toBeNull();
  });

  it("names a custom easing curve after its Class on the three curve enums, and on no other enum", () => {
    const curve = (guid: string): SerializedPin => ({ id: "curve", name: "Curve", kind: "data", direction: "in", type: { kind: "enumRef", guid } });
    for (const guid of ["engine:EasingCurve", "engine:CurveInterpolation", "engine:Text2DAppearTransition"]) {
      expect(pinDefaultPreview(curve(guid), { "default:curve": "class:Smooth Step" }, false), guid)
        .toEqual({ kind: "enumRef", text: "Smooth Step (Custom)" });
    }
    expect(pinDefaultPreview(curve("engine:EasingCurve"), { "default:curve": "quadInOut" }, false))
      .toEqual({ kind: "enumRef", text: "Quad In Out" });
    expect(pinDefaultPreview(curve("e1"), { "default:curve": "class:Smooth" }, false)).not.toEqual({ kind: "enumRef", text: "Smooth (Custom)" });
  });

  it.each([
    {
      properties: { "default:classId": "Mannequin", classId: "Actor" },
      want: "Mannequin",
    },
  ])(
    "shows the selected class with defaults $properties",
    ({ properties, want }) => {
      const classPin: SerializedPin = {
        id: "classId",
        name: "Class ID",
        kind: "data",
        direction: "in",
        type: { kind: "classRef", classId: "Actor" },
      };
      expect(pinDefaultPreview(classPin, properties, false)).toEqual({
        kind: "classRef",
        text: want,
      });
      expect(pinDefaultPreview(classPin, properties, true)).toBeNull();
    },
  );

  it("previews the catalog class default when no class is authored", () => {
    const classPin: SerializedPin = {
      id: "classId",
      name: "Class ID",
      kind: "data",
      direction: "in",
      type: { kind: "classRef", classId: "Actor" },
      defaultValue: "Mannequin",
    };
    expect(pinDefaultPreview(classPin, {}, false)).toEqual({
      kind: "classRef",
      text: "Mannequin",
    });
  });

  it("returns an assetRef type name instead of the authored guid", () => {
    const assetPin = pin({
      id: "asset",
      name: "asset",
      kind: "data",
      direction: "in",
      type: { kind: "assetRef", assetType: "Audio" },
    });
    expect(
      pinDefaultPreview(assetPin, { "default:asset": "audio-1" }, false),
    ).toEqual({ kind: "assetRef", text: "Audio" });
  });

  it("returns object, actor, and struct constraint type names", () => {
    const objectPin = pin({
      id: "target",
      name: "target",
      kind: "data",
      direction: "in",
      type: { kind: "objectRef", classId: "CameraComponent" },
    });
    const actorPin = pin({
      id: "actor",
      name: "actor",
      kind: "data",
      direction: "in",
      type: { kind: "objectRef", classId: "Actor" },
    });
    const structPin = pin({
      id: "hit",
      name: "hit",
      kind: "data",
      direction: "in",
      type: { kind: "structRef", guid: "struct-stats" },
    });
    expect(pinDefaultPreview(objectPin, {}, false)).toEqual({
      kind: "objectRef",
      text: "CameraComponent",
      placeholder: true,
    });
    expect(pinDefaultPreview(actorPin, {}, false)).toEqual({
      kind: "objectRef",
      text: "Actor",
      placeholder: true,
    });
    // A Timeline Asset's class id holds its guid: the host names it.
    const timelinePin = { ...objectPin, type: { kind: "objectRef" as const, classId: "Timeline:1f" } };
    expect(pinDefaultPreview(timelinePin, {}, false, { "Timeline:1f": "Door Swing Timeline" })).toEqual({
      kind: "objectRef",
      text: "Door Swing Timeline",
      placeholder: true,
    });
    // A pin that reads Self while unwired names Self in place of its class.
    expect(pinDefaultPreview({ ...objectPin, selfWhenUnwired: true }, {}, false)).toEqual({
      kind: "objectRef",
      text: "Self",
      placeholder: true,
    });
    expect(
      pinDefaultPreview(structPin, {}, false, { "struct-stats": "Stats" }),
    ).toEqual({ kind: "structRef", text: "Stats" });
    expect(
      pinDefaultPreview(
        pin({
          id: "hit",
          name: "hit",
          kind: "data",
          direction: "in",
          type: { kind: "structRef", guid: "engine:HitResult" },
        }),
        {},
        false,
      ),
    ).toEqual({ kind: "structRef", text: "HitResult" });
  });

  it("names the chosen Input asset on Input pins, None while unbound, and nothing once wired", () => {
    const inputPin = pin({ id: "input", name: "Input", kind: "data", direction: "in", type: { kind: "structRef", guid: "engine:InputType" } });
    const bindingPin = pin({ id: "binding", name: "Input Binding", kind: "data", direction: "in", type: { kind: "structRef", guid: "engine:InputBinding" } });
    expect(pinDefaultPreview(inputPin, {}, false)).toEqual({ kind: "structRef", text: "None", placeholder: true });
    expect(pinDefaultPreview(bindingPin, {}, false)).toEqual({ kind: "structRef", text: "None", placeholder: true });
    expect(pinDefaultPreview(inputPin, { "default:input": { Name: "Jump", Asset: "jump" } }, false)).toEqual({ kind: "structRef", text: "Jump" });
    expect(pinDefaultPreview(bindingPin, { "default:binding": { Input: { Name: "Move", Asset: "move" } } }, false))
      .toEqual({ kind: "structRef", text: "Move" });
    expect(pinDefaultPreview(bindingPin, {}, true)).toBeNull();
  });

  it("names the entry of a Data Tree Entry pin by its path, and None while no entry is picked", () => {
    const entryPin = pin({ id: "ref", name: "Ref", kind: "data", direction: "in", type: { kind: "structRef", guid: "engine:DataTreeEntry" } });
    expect(pinDefaultPreview(entryPin, { "default:ref": { Tree: "items", Entry: "Weapons/Sword", EntryId: "e" } }, false))
      .toEqual({ kind: "structRef", text: "Weapons/Sword" });
    expect(pinDefaultPreview(entryPin, { "default:ref": { Tree: "items", Entry: "" } }, false)).toEqual({ kind: "structRef", text: "None", placeholder: true });
    expect(pinDefaultPreview(entryPin, {}, false)).toEqual({ kind: "structRef", text: "None", placeholder: true });
    // Where the host knows the project's Data Trees, a renamed entry's path is the one it has now.
    const paths = { items: { name: "Items", paths: { e: "Weapons/Blade" } } };
    expect(pinDefaultPreview(entryPin, { "default:ref": { Tree: "items", Entry: "Weapons/Sword", EntryId: "e" } }, false, undefined, paths))
      .toEqual({ kind: "structRef", text: "Weapons/Blade" });
  });

  it("returns null when the pin is connected", () => {
    expect(
      pinDefaultPreview(condition, { "default:condition": true }, true),
    ).toBeNull();
    expect(
      pinDefaultPreview(message, { "default:message": "hi" }, true),
    ).toBeNull();
    expect(
      pinDefaultPreview(
        pin({
          id: "target",
          name: "target",
          kind: "data",
          direction: "in",
          type: { kind: "objectRef", classId: "Actor" },
        }),
        {},
        true,
      ),
    ).toBeNull();
  });

  it("returns null for exec and outputs", () => {
    expect(pinDefaultPreview(execIn, {}, false)).toBeNull();
    expect(pinDefaultPreview(thenOut, {}, false)).toBeNull();
    expect(pinDefaultPreview(resultOut, { "default:result": 4 }, false)).toBeNull();
  });

  it("previews a generic input as a float field", () => {
    const generic = pin({
      id: "a",
      name: "A",
      kind: "data",
      direction: "in",
      type: { kind: "generic" },
    });
    expect(pinDefaultPreview(generic, {}, false)).toEqual({
      kind: "float",
      text: "0",
    });
    expect(
      pinDefaultPreview(generic, { "default:a": [1.5] }, false),
    ).toEqual({ kind: "float", text: "1.5" });
  });

  it("previews an unwired generic input as its host fallback type", () => {
    const splitValue = pin({
      id: "value",
      name: "Value",
      kind: "data",
      direction: "in",
      type: { kind: "generic", accepts: ["vec2", "vec3", "color"], fallback: "color" },
    });
    expect(
      pinDefaultPreview(splitValue, { "default:value": [1, 0, 0, 1] }, false),
    ).toEqual({ kind: "color", rgb: "rgb(255, 0, 0)" });
  });

  it("uses catalog defaultValue number arrays when nothing is authored", () => {
    const roughness: SerializedPin = {
      id: "roughness",
      name: "Roughness",
      kind: "data",
      direction: "in",
      type: { kind: "float" },
      defaultValue: [0.5],
    };
    expect(pinDefaultPreview(roughness, {}, false)).toEqual({
      kind: "float",
      text: "0.5",
    });
  });

  it("reads default:pinId when the display name differs", () => {
    const metallic: SerializedPin = {
      id: "metallic",
      name: "Metallic",
      kind: "data",
      direction: "in",
      type: { kind: "float" },
      defaultValue: [0],
    };
    expect(
      pinDefaultPreview(metallic, { "default:metallic": [0.8] }, false),
    ).toEqual({ kind: "float", text: "0.8" });
  });

  it("renders a color swatch for colorHint vector pins from number arrays", () => {
    const baseColor: SerializedPin = {
      id: "baseColor",
      name: "Base Color",
      kind: "data",
      direction: "in",
      type: { kind: "vec3" },
      colorHint: true,
      defaultValue: [0.8, 0.8, 0.8],
    };
    expect(pinDefaultPreview(baseColor, {}, false)).toEqual({
      kind: "color",
      rgb: "rgb(204, 204, 204)",
    });
    expect(
      pinDefaultPreview(baseColor, {}, true),
    ).toBeNull();
  });

  it("joins vec2 number-array defaults", () => {
    const tiling: SerializedPin = {
      id: "tiling",
      name: "Tiling",
      kind: "data",
      direction: "in",
      type: { kind: "vec2" },
      defaultValue: [1, 1],
    };
    expect(pinDefaultPreview(tiling, {}, false)).toEqual({
      kind: "vec2",
      text: "1, 1",
    });
  });

  it("shows a Self field on an unwired pin the catalog marks selfWhenUnwired, and none once wired", () => {
    const actor: SerializedPin = { id: "actor", name: "actor", kind: "data", direction: "in", optional: true, selfWhenUnwired: true, type: { kind: "objectRef", classId: "Actor" } };
    const water: SerializedPin = { id: "waterActor", name: "Water Actor", kind: "data", direction: "in", optional: true, type: { kind: "objectRef", classId: "Actor" } };
    expect(pinDefaultPreview(actor, {}, false)).toEqual({ kind: "objectRef", text: "Self", placeholder: true });
    expect(pinDefaultPreview(actor, {}, true)).toBeNull();
    // An optional pin that does not read Self keeps its class placeholder.
    expect(pinDefaultPreview(water, {}, false)).toEqual({ kind: "objectRef", text: "Actor", placeholder: true });
  });

  it("returns null for texture pins", () => {
    const texture = pin({
      id: "texture",
      name: "Texture",
      kind: "data",
      direction: "in",
      type: { kind: "texture" },
    });
    expect(pinDefaultPreview(texture, {}, false)).toBeNull();
  });
});
