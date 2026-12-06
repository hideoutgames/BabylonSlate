import { describe, expect, it } from "vitest";
import {
  extensionFieldAssetReferences, extensionSettingsFields, normalizeExtensionContributions, normalizeExtensionFields, resolveExtensionFieldValues,
} from "./extension-fields";
import { createDefaultExtensionSettings, decodeExtensionSettings, encodeExtensionSettings } from "./extension-settings";

const settings = {
  title: "Discord",
  sections: [
    { id: "app", title: "Application", fields: [
      { id: "applicationId", label: "Application ID", type: "text", hint: "From the Developer Portal." },
      { id: "showElapsed", label: "Show Elapsed Time", type: "toggle", default: true },
    ] },
    { id: "presence", title: "Presence", fields: [
      { id: "refresh", label: "Refresh Interval", type: "number", min: 5, max: 60, unit: "s" },
      { id: "count", label: "Party Size", type: "number", integer: true, default: 2.6 },
      { id: "mode", label: "Mode", type: "choice", options: [{ value: "solo", label: "Solo" }, { value: "party", label: "Party" }] },
      { id: "notes", label: "Notes", type: "code", language: "glsl" },
    ] },
  ],
};

describe("Extension fields", () => {
  it("fill each type's default and keep the category title the extension chose", () => {
    const contributions = normalizeExtensionContributions({ settings });
    expect(contributions.settings?.title).toBe("Discord");
    expect(extensionSettingsFields(contributions)).toEqual([
      { id: "applicationId", label: "Application ID", hint: "From the Developer Portal.", type: "text", default: "" },
      { id: "showElapsed", label: "Show Elapsed Time", type: "toggle", default: true },
      { id: "refresh", label: "Refresh Interval", type: "number", default: 5, integer: false, min: 5, max: 60, unit: "s" },
      { id: "count", label: "Party Size", type: "number", default: 3, integer: true },
      { id: "mode", label: "Mode", type: "choice", default: "solo", options: [{ value: "solo", label: "Solo" }, { value: "party", label: "Party" }] },
      { id: "notes", label: "Notes", type: "code", language: "glsl", default: "" },
    ]);
    expect(normalizeExtensionContributions(undefined)).toEqual({});
    expect(normalizeExtensionContributions({})).toEqual({});
  });

  it.each([
    ["a category without a title", { settings: { ...settings, title: " " } }, /title is required/],
    ["a category without sections", { settings: { title: "Empty", sections: [] } }, /at least one section/],
    ["a section without fields", { settings: { title: "T", sections: [{ id: "s", title: "S", fields: [] }] } }, /at least one field/],
    ["one field id in two sections", { settings: { title: "T", sections: [
      { id: "a", title: "A", fields: [{ id: "x", label: "X", type: "text" }] },
      { id: "b", title: "B", fields: [{ id: "x", label: "X", type: "toggle" }] },
    ] } }, /Duplicate field id: x/],
    ["an unknown field type", { settings: { title: "T", sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "slider" }] }] } }, /unknown type/],
    ["a default of the wrong type", { settings: { title: "T", sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "toggle", default: "yes" }] }] } }, /does not match its type/],
    ["a choice default outside its options", { settings: { title: "T", sections: [{ id: "s", title: "S", fields: [
      { id: "x", label: "X", type: "choice", options: [{ value: "a", label: "A" }], default: "b" },
    ] }] } }, /does not match its type/],
    ["a min above its max", { settings: { title: "T", sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "number", min: 2, max: 1 }] }] } }, /min is above its max/],
    ["a field id that is not an identifier", { settings: { title: "T", sections: [{ id: "s", title: "S", fields: [{ id: "1st", label: "X", type: "text" }] }] } }, /must start with a letter/],
  ])("reject %s", (_name, contributes, message) => {
    expect(() => normalizeExtensionContributions(contributes)).toThrow(message);
  });

  it("resolve stored values by field type, falling back to defaults and dropping unknown keys", () => {
    const fields = extensionSettingsFields(normalizeExtensionContributions({ settings }));
    expect(resolveExtensionFieldValues(fields, {
      applicationId: 42, showElapsed: false, refresh: 600, count: 4.4, mode: "raid", notes: "x", stray: "kept?",
    })).toEqual({ applicationId: "", showElapsed: false, refresh: 60, count: 4, mode: "solo", notes: "x" });
    expect(resolveExtensionFieldValues(fields)).toEqual({ applicationId: "", showElapsed: true, refresh: 5, count: 3, mode: "solo", notes: "" });
  });

  it("normalize graph nodes with their pins, hosts and call", () => {
    expect(normalizeExtensionContributions({ nodes: [
      { id: "update", title: "Update Presence", call: "updatePresence", hosts: ["GameInstance"], latent: true,
        inputs: [{ id: "details", name: "Details", type: "string", default: "In Menus" }], outputs: [{ id: "ok", name: "Success", type: "bool" }] },
    ] }).nodes).toEqual([{
      id: "update", title: "Update Presence", call: "updatePresence", pure: false, latent: true, hosts: ["GameInstance"],
      inputs: [{ id: "details", name: "Details", type: "string", default: "In Menus" }], outputs: [{ id: "ok", name: "Success", type: "bool" }],
    }]);
    expect(normalizeExtensionContributions({ nodes: [] })).toEqual({});
  });

  it("normalize every pin form, naming the extension's own enums and asset types, and read the normalized form back", () => {
    const raw = {
      assetTypes: [
        { id: "dialogue", title: "Dialogue", editorOnly: false, sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "text" }] }] },
        { id: "notes", title: "Notes", sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "text" }] }] },
      ],
      enums: [{ id: "dialogueState", displayName: "Dialogue State", members: [{ name: "Idle" }] }],
      nodes: [{ id: "n", title: "N", call: "f", inputs: [
        { id: "player", name: "Player", type: "object", class: "DialoguePlayer" },
        { id: "dialogue", name: "Dialogue", type: "asset", assetType: "dialogue" },
        { id: "texture", name: "Texture", type: "asset", assetType: "Texture" },
        { id: "state", name: "State", type: "enum", enum: "dialogueState" },
        { id: "mode", name: "Mode", type: "enum", enum: "engine:collisionChannel" },
        { id: "lines", name: "Lines", type: "array", of: "string" },
        { id: "states", name: "States", type: "array", of: { type: "enum", enum: "dialogueState" } },
        { id: "players", name: "Players", type: "array", of: { type: "object", class: "Actor" } },
        { id: "dialogues", name: "Dialogues", type: "array", of: { type: "asset", assetType: "dialogue" } },
      ] }],
    };
    const contributes = normalizeExtensionContributions(raw);
    expect(contributes.nodes?.[0]?.inputs.map((pin) => [pin.id, pin.type])).toEqual([
      ["player", { kind: "object", class: "DialoguePlayer" }],
      ["dialogue", { kind: "asset", assetType: "dialogue" }],
      ["texture", { kind: "asset", assetType: "Texture" }],
      ["state", { kind: "enum", enum: "dialogueState" }],
      ["mode", { kind: "enum", enum: "engine:collisionChannel" }],
      ["lines", { kind: "array", of: "string" }],
      ["states", { kind: "array", of: { kind: "enum", enum: "dialogueState" } }],
      ["players", { kind: "array", of: { kind: "object", class: "Actor" } }],
      ["dialogues", { kind: "array", of: { kind: "asset", assetType: "dialogue" } }],
    ]);
    // Saved manifests hold the normalized form.
    const manifest = { ...createDefaultExtensionSettings({ extensionGuid: "dialogue", displayName: "Dialogue" }), contributes };
    expect(decodeExtensionSettings(encodeExtensionSettings(manifest)).contributes).toEqual(contributes);
  });

  it.each([
    ["an unknown type", { type: "actor" }, "Node n pin p has an unknown type: actor. Use a built-in pin type, object, asset, enum or array."],
    ["an object without a class", { type: "object" }, "Node n pin p needs a class."],
    ["an asset without an assetType", { type: "asset" }, "Node n pin p needs an assetType."],
    ["an enum without an enum", { type: "enum", enum: " " }, "Node n pin p needs an enum."],
    ["an array of arrays", { type: "array", of: { type: "array", of: "string" } }, "Node n pin p: an array cannot hold arrays."],
    ["an array of array by name", { type: "array", of: "array" }, "Node n pin p: an array cannot hold arrays."],
    ["an array item without its class", { type: "array", of: { type: "object" } }, "Node n pin p needs a class."],
    ["an Editor Only asset type of its own", { type: "asset", assetType: "notes" }, "Node n pin p names the asset type notes, which is Editor Only and never reaches games."],
    ["an enum that is neither its own nor a guid", { type: "enum", enum: "mood" }, "Node n pin p names an unknown enum: mood."],
    ["a default on an enum input", { type: "enum", enum: "state", default: "Idle" }, "Node n input p has a default that does not match its type."],
  ])("reject a node pin with %s", (_name, type, message) => {
    expect(() => normalizeExtensionContributions({
      assetTypes: [{ id: "notes", title: "Notes", sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "text" }] }] }],
      enums: [{ id: "state", displayName: "State", members: [{ name: "Idle" }] }],
      nodes: [{ id: "n", title: "N", call: "f", inputs: [{ id: "p", name: "P", ...type }] }],
    })).toThrow(message);
  });

  it.each([
    ["a call that is not an identifier", { id: "n", title: "N", call: "a.b" }, /must name a game library export/],
    ["a pure latent node", { id: "n", title: "N", call: "f", pure: true, latent: true, outputs: [{ id: "o", name: "O", type: "int" }] }, /both pure and latent/],
    ["a pure node without outputs", { id: "n", title: "N", call: "f", pure: true }, /needs an output/],
    ["an exec pin id", { id: "n", title: "N", call: "f", inputs: [{ id: "execIn", name: "X", type: "int" }] }, /other than execIn or execOut/],
    ["an unknown pin type", { id: "n", title: "N", call: "f", inputs: [{ id: "x", name: "X", type: "actor" }] }, /unknown type: actor/],
    ["one pin id twice", { id: "n", title: "N", call: "f", inputs: [{ id: "x", name: "X", type: "int" }], outputs: [{ id: "x", name: "Y", type: "int" }] }, /duplicate pin ids/],
    ["an input default of the wrong type", { id: "n", title: "N", call: "f", inputs: [{ id: "x", name: "X", type: "int", default: "2" }] }, /does not match its type/],
  ])("reject a node with %s", (_name, node, message) => {
    expect(() => normalizeExtensionContributions({ nodes: [node] })).toThrow(message);
  });

  it("normalize menu entries and reject unknown menus or a command listed twice in one menu", () => {
    expect(normalizeExtensionContributions({ menus: [
      { menu: "contentBrowser.asset", command: "inspect", title: " Inspect Asset " },
      { menu: "outliner.actor", command: "inspect" },
    ] }).menus).toEqual([
      { menu: "contentBrowser.asset", command: "inspect", title: "Inspect Asset" },
      { menu: "outliner.actor", command: "inspect" },
    ]);
    expect(() => normalizeExtensionContributions({ menus: [{ menu: "toolbar", command: "x" }] })).toThrow("Unknown extension menu: toolbar");
    expect(() => normalizeExtensionContributions({ menus: [{ menu: "debug", command: "x" }, { menu: "debug", command: "x" }] })).toThrow(/appears twice/);
  });

  it("normalize asset types: Editor Only unless turned off, sections filled like settings", () => {
    expect(normalizeExtensionContributions({ assetTypes: [
      { id: "preset", title: " Weather Preset ", iconKey: "Cloud", sections: [{ id: "sky", title: "Sky", fields: [{ id: "rain", label: "Rain", type: "toggle" }] }] },
      { id: "zone", title: "Weather Zone", category: "World", editorOnly: false, description: "Where weather applies.",
        sections: [{ id: "size", title: "Size", fields: [{ id: "radius", label: "Radius", type: "number", min: 1 }] }] },
    ] }).assetTypes).toEqual([
      { id: "preset", title: "Weather Preset", iconKey: "Cloud", editorOnly: true,
        sections: [{ id: "sky", title: "Sky", fields: [{ id: "rain", label: "Rain", type: "toggle", default: false }] }] },
      { id: "zone", title: "Weather Zone", category: "World", description: "Where weather applies.", editorOnly: false,
        sections: [{ id: "size", title: "Size", fields: [{ id: "radius", label: "Radius", type: "number", default: 1, integer: false, min: 1 }] }] },
    ]);
    expect(normalizeExtensionContributions({ assetTypes: [] })).toEqual({});
  });

  it.each([
    ["without sections", [{ id: "a", title: "A", sections: [] }], /at least one section/],
    ["with one field id in two sections", [{ id: "a", title: "A", sections: [
      { id: "s", title: "S", fields: [{ id: "x", label: "X", type: "text" }] },
      { id: "t", title: "T", fields: [{ id: "x", label: "X", type: "text" }] },
    ] }], /Duplicate field id: x/],
    ["declared twice", [
      { id: "a", title: "A", sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "text" }] }] },
      { id: "a", title: "B", sections: [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "text" }] }] },
    ], /asset type ids must be unique/],
    ["with an id that is not an identifier", [{ id: "a.b", title: "A", sections: [] }], /must start with a letter/],
    ["with a non-boolean editorOnly", [{ id: "a", title: "A", editorOnly: "no", sections: [] }], /editorOnly must be true or false/],
  ])("reject an asset type %s", (_name, assetTypes, message) => {
    expect(() => normalizeExtensionContributions({ assetTypes })).toThrow(message);
  });

  it("normalize the asset, vector, colour, list and custom types with their defaults", () => {
    expect(normalizeExtensionFields([
      { id: "speaker", label: "Speaker", type: "asset", assetTypes: ["extension.dialogue.speaker", "Texture"] },
      { id: "icon", label: "Icon", type: "asset", default: "tex-1" },
      { id: "offset", label: "Offset", type: "vector2", unit: "px" },
      { id: "spawn", label: "Spawn", type: "vector3", default: [1, 2, 3] },
      { id: "tint", label: "Tint", type: "color" },
      { id: "tags", label: "Tags", type: "list", item: { type: "text", default: "new" }, default: ["a"], maxItems: 4 },
      { id: "choices", label: "Choices", type: "list", fields: [{ id: "text", label: "Text", type: "text" }], labelField: "text",
        default: [{ text: "Yes" }, { id: "keep", text: "No" }], minItems: 1 },
      { id: "layout", label: "Layout", type: "custom", editor: "layout", default: { columns: 2 } },
      { id: "blank", label: "Blank", type: "custom", editor: "blank" },
      { id: "steps", label: "Steps", type: "list", item: { type: "number", default: 5 }, minItems: 2 },
      { id: "lines", label: "Lines", type: "list", item: { type: "text" }, editor: "lines" },
    ])).toEqual([
      { id: "speaker", label: "Speaker", type: "asset", assetTypes: ["extension.dialogue.speaker", "Texture"], default: null },
      { id: "icon", label: "Icon", type: "asset", assetTypes: [], default: "tex-1" },
      { id: "offset", label: "Offset", type: "vector2", default: [0, 0], unit: "px" },
      { id: "spawn", label: "Spawn", type: "vector3", default: [1, 2, 3] },
      { id: "tint", label: "Tint", type: "color", default: [1, 1, 1, 1] },
      { id: "tags", label: "Tags", type: "list", of: { kind: "value", field: { id: "value", label: "Item", type: "text", default: "new" } },
        default: ["a"], maxItems: 4 },
      { id: "choices", label: "Choices", type: "list",
        of: { kind: "struct", fields: [{ id: "text", label: "Text", type: "text", default: "" }], labelField: "text" },
        // The item without an id gets the smallest unused one.
        default: [{ id: "item-1", text: "Yes" }, { id: "keep", text: "No" }], minItems: 1 },
      { id: "layout", label: "Layout", type: "custom", editor: "layout", default: { columns: 2 } },
      { id: "blank", label: "Blank", type: "custom", editor: "blank", default: null },
      // Without a default, a list starts with minItems items of defaults.
      { id: "steps", label: "Steps", type: "list", of: { kind: "value", field: { id: "value", label: "Item", type: "number", default: 5, integer: false } },
        default: [5, 5], minItems: 2 },
      // A list may name a property editor; its value is still resolved as a list.
      { id: "lines", label: "Lines", type: "list", of: { kind: "value", field: { id: "value", label: "Item", type: "text", default: "" } },
        default: [], editor: "lines" },
    ]);
  });

  const field = (extra: Record<string, unknown>) => ({ id: "x", label: "X", ...extra });
  it.each([
    ["an asset default that is not a guid", field({ type: "asset", default: 3 }), /does not match its type/],
    ["asset types that are not a list", field({ type: "asset", assetTypes: "Texture" }), /assetTypes must be a list/],
    ["a vector2 default of three numbers", field({ type: "vector2", default: [1, 2, 3] }), /does not match its type/],
    ["a vector3 default with text", field({ type: "vector3", default: [1, "2", 3] }), /does not match its type/],
    ["a colour channel above 1", field({ type: "color", default: [2, 0, 0, 1] }), /does not match its type/],
    ["a colour without alpha", field({ type: "color", default: [1, 0, 0] }), /does not match its type/],
    ["a list with neither item nor fields", field({ type: "list" }), /needs either item or fields/],
    ["a list with both item and fields", field({ type: "list", item: { type: "text" }, fields: [{ id: "a", label: "A", type: "text" }] }), /needs either item or fields/],
    ["a list inside a list", field({ type: "list", item: { type: "list", item: { type: "text" } } }), /Lists cannot contain lists/],
    ["a list inside a struct list", field({ type: "list", fields: [{ id: "inner", label: "Inner", type: "list", item: { type: "text" } }] }), /Lists cannot contain lists/],
    ["an item field named id", field({ type: "list", fields: [{ id: "id", label: "Id", type: "text" }] }), /cannot have an item field with id id/],
    ["one item field id twice", field({ type: "list", fields: [{ id: "a", label: "A", type: "text" }, { id: "a", label: "B", type: "text" }] }), /duplicate item field id: a/],
    ["a labelField naming no item field", field({ type: "list", fields: [{ id: "a", label: "A", type: "text" }], labelField: "b" }), /labelField names no item field: b/],
    ["a default item of the wrong type", field({ type: "list", item: { type: "number" }, default: ["one"] }), /does not match its type/],
    ["a default struct item with a bad field", field({ type: "list", fields: [{ id: "a", label: "A", type: "toggle" }], default: [{ a: "yes" }] }), /does not match its type/],
    ["a default struct item with an empty id", field({ type: "list", fields: [{ id: "a", label: "A", type: "toggle" }], default: [{ id: "" }] }), /does not match its type/],
    ["a default longer than maxItems", field({ type: "list", item: { type: "text" }, default: ["a", "b"], maxItems: 1 }), /default of 2 items, outside its minItems and maxItems/],
    ["a default shorter than minItems", field({ type: "list", item: { type: "text" }, minItems: 1, default: [] }), /default of 0 items/],
    ["minItems above maxItems", field({ type: "list", item: { type: "text" }, minItems: 3, maxItems: 2 }), /minItems is above its maxItems/],
    ["a fractional maxItems", field({ type: "list", item: { type: "text" }, maxItems: 1.5 }), /maxItems must be a whole number/],
    ["a custom field without an editor", field({ type: "custom" }), /Field x editor is required/],
    ["a list with a blank editor", field({ type: "list", item: { type: "text" }, editor: " " }), /editor must be the id of a property editor/],
    ["a custom default that is not JSON", field({ type: "custom", editor: "e", default: { at: Number.NaN } }), /does not match its type/],
  ])("reject %s", (_name, value, message) => {
    expect(() => normalizeExtensionFields([value])).toThrow(message);
  });

  it("allow custom fields in lists and resolve list items by their item field, keeping ids and filling missing ones", () => {
    const [list] = normalizeExtensionFields([{ id: "choices", label: "Choices", type: "list", minItems: 1, maxItems: 3, fields: [
      { id: "text", label: "Text", type: "text", default: "Choice" },
      { id: "weight", label: "Weight", type: "number", min: 0 },
      { id: "style", label: "Style", type: "custom", editor: "style", default: "plain" },
    ] }]);
    const resolve = (value: unknown) => resolveExtensionFieldValues([list!], { choices: value }).choices;
    expect(resolve([
      { id: "item-2", text: "Go", weight: -4, stray: 1 },
      { text: "Stay", style: { bold: true } },
      { id: "item-2", text: "Repeat" },
      { text: "Over the maximum" },
    ])).toEqual([
      { id: "item-2", text: "Go", weight: 0, style: "plain" },
      // item-1 is the smallest unused id; the repeated item-2 gets the next free one.
      { id: "item-1", text: "Stay", weight: 0, style: { bold: true } },
      { id: "item-3", text: "Repeat", weight: 0, style: "plain" },
    ]);
    // Below minItems, an item of defaults is added; a value that is not a list falls back to the default.
    expect(resolve([])).toEqual([{ id: "item-1", text: "Choice", weight: 0, style: "plain" }]);
    expect(resolve("choices")).toEqual([{ id: "item-1", text: "Choice", weight: 0, style: "plain" }]);

    const [tags] = normalizeExtensionFields([{ id: "tags", label: "Tags", type: "list", item: { type: "number", integer: true, default: 1 } }]);
    expect(resolveExtensionFieldValues([tags!], { tags: [2.4, "x", 7] }).tags).toEqual([2, 1, 7]);
  });

  it("resolve stored asset, vector, colour and custom values, falling back to defaults", () => {
    const fields = normalizeExtensionFields([
      { id: "icon", label: "Icon", type: "asset", default: "tex-1" },
      { id: "offset", label: "Offset", type: "vector2", default: [1, 1] },
      { id: "spawn", label: "Spawn", type: "vector3" },
      { id: "tint", label: "Tint", type: "color" },
      { id: "layout", label: "Layout", type: "custom", editor: "layout", default: { columns: 2 } },
    ]);
    expect(resolveExtensionFieldValues(fields, { icon: null, offset: [3, 4], spawn: [1, 2], tint: [2, -1, 0.5, 1], layout: [1, "two", null] }))
      .toEqual({ icon: null, offset: [3, 4], spawn: [0, 0, 0], tint: [1, 0, 0.5, 1], layout: [1, "two", null] });
    expect(resolveExtensionFieldValues(fields, { icon: "", offset: [1, Number.NaN], tint: "red", layout: { bad: undefined } }))
      .toEqual({ icon: "tex-1", offset: [1, 1], spawn: [0, 0, 0], tint: [1, 1, 1, 1], layout: { columns: 2 } });
  });

  it("list the asset guids of asset fields and list items once each, in field order", () => {
    const fields = normalizeExtensionFields([
      { id: "portrait", label: "Portrait", type: "asset" },
      { id: "voices", label: "Voices", type: "list", item: { type: "asset" } },
      { id: "lines", label: "Lines", type: "list", fields: [{ id: "speaker", label: "Speaker", type: "asset" }, { id: "text", label: "Text", type: "text" }] },
      { id: "note", label: "Note", type: "text" },
    ]);
    expect(extensionFieldAssetReferences(fields, {
      portrait: "tex-1",
      voices: ["snd-1", null, "tex-1"],
      lines: [{ id: "item-1", speaker: "spk-1", text: "tex-9" }, { id: "item-2", speaker: null }, "broken"],
      note: "spk-2",
    })).toEqual(["tex-1", "snd-1", "spk-1"]);
  });

  it("round-trip in the manifest and reject a malformed command form", () => {
    const contributes = normalizeExtensionContributions({ settings: { ...settings, sections: [...settings.sections, { id: "more", title: "More", fields: [
      { id: "portrait", label: "Portrait", type: "asset", assetTypes: ["Texture"] },
      { id: "tint", label: "Tint", type: "color" },
      { id: "tags", label: "Tags", type: "list", item: { type: "text" }, maxItems: 3 },
      { id: "choices", label: "Choices", type: "list", fields: [{ id: "text", label: "Text", type: "text" }], labelField: "text", default: [{ text: "Yes" }] },
      { id: "layout", label: "Layout", type: "custom", editor: "layout" },
    ] }] } });
    const manifest = { ...createDefaultExtensionSettings({ extensionGuid: "discord", displayName: "Discord" }), contributes };
    expect(decodeExtensionSettings(encodeExtensionSettings(manifest)).contributes).toEqual(contributes);
    expect(() => normalizeExtensionFields([{ id: "a", label: "A", type: "text" }, { id: "a", label: "B", type: "text" }])).toThrow(/Duplicate field id/);
    expect(() => normalizeExtensionFields("fields")).toThrow(/must be a list/);
  });
});
