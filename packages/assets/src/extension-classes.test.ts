import { describe, expect, it } from "vitest";
import { extensionGeneratedGuid } from "@haptic/core";
import { normalizeExtensionContributions } from "./extension-fields";
import { extensionPinTypeSpec } from "./extension-pin-types";
import { createDefaultExtensionSettings, decodeExtensionSettings, encodeExtensionSettings } from "./extension-settings";

const GUID = "a1e00000-0000-4000-8000-000000000003";
const section = [{ id: "s", title: "S", fields: [{ id: "x", label: "X", type: "text" }] }];
const assetTypes = [
  { id: "speaker", title: "Speaker", editorOnly: false, sections: section },
  { id: "notes", title: "Notes", sections: section },
];
const enums = [{ id: "dialogueState", displayName: "Dialogue State", members: [{ name: "Idle" }, { name: "Line" }] }];
const player = (overrides: Record<string, unknown> = {}) => ({ id: "DialoguePlayer", displayName: "Dialogue Player", ...overrides });
/** Contributions with the shared asset types and enum plus the given classes. */
const contributes = (...classes: unknown[]) => normalizeExtensionContributions({ assetTypes, enums, classes });

describe("extension enums", () => {
  it("keep their members in order and read their normalized form back", () => {
    const normalized = normalizeExtensionContributions({ enums });
    expect(normalized.enums).toEqual(enums);
    expect(normalizeExtensionContributions(JSON.parse(JSON.stringify(normalized)))).toEqual(normalized);
    expect(normalizeExtensionContributions({ enums: [] })).toEqual({});
  });

  it.each([
    ["two enums with one id", [enums[0], enums[0]], "Extension enum ids must be unique."],
    ["no members", [{ id: "mood", displayName: "Mood" }], "Enum mood needs at least one member."],
    ["an empty member list", [{ id: "mood", displayName: "Mood", members: [] }], "Enum mood needs at least one member."],
    ["an empty member name", [{ id: "mood", displayName: "Mood", members: [{ name: "Calm" }, { name: " " }] }], "Enum mood member names must be unique and not empty."],
    ["a member name twice", [{ id: "mood", displayName: "Mood", members: [{ name: "Calm" }, { name: "Calm" }] }], "Enum mood member names must be unique and not empty."],
    ["an id that is not an id", [{ id: "my mood", displayName: "Mood", members: [{ name: "Calm" }] }], /Enum id my mood must start with a letter/],
  ])("reject %s", (_name, value, message) => {
    expect(() => normalizeExtensionContributions({ enums: value })).toThrow(message);
  });
});

describe("extension classes", () => {
  it("fill each member's defaults, keep what the manifest declares and read their normalized form back", () => {
    const normalized = contributes(player({
      properties: [
        { id: "dialogue", displayName: "Dialogue", type: "asset", assetType: "speaker", required: true },
        { id: "state", displayName: "State", type: "enum", enum: "dialogueState", default: "Line" },
        { id: "speed", displayName: "Speed", type: "float", default: 1.5 },
      ],
      events: [{ id: "onChoice", displayName: "On Choice", pins: [
        { id: "prompt", name: "Prompt", type: "string" }, { id: "options", name: "Options", type: "array", of: "string" },
      ] }, { id: "onStarted", displayName: "On Started" }],
      functions: [
        { id: "chooseOption", displayName: "Choose Option", call: "chooseOption", latent: true,
          inputs: [{ id: "index", name: "Index", type: "int", default: 0 }], outputs: [{ id: "chosen", name: "Chosen", type: "bool" }] },
        { id: "getFlag", displayName: "Get Flag", category: "Flags", call: "getFlag", pure: true,
          outputs: [{ id: "value", name: "Value", type: "bool" }] },
      ],
    }));
    expect(normalized.classes).toEqual([{
      id: "DialoguePlayer", displayName: "Dialogue Player",
      properties: [
        { id: "dialogue", displayName: "Dialogue", type: { kind: "asset", assetType: "speaker" }, required: true },
        { id: "state", displayName: "State", type: { kind: "enum", enum: "dialogueState" }, required: false, default: "Line" },
        { id: "speed", displayName: "Speed", type: "float", required: false, default: 1.5 },
      ],
      events: [
        { id: "onChoice", displayName: "On Choice", pins: [
          { id: "prompt", name: "Prompt", type: "string" }, { id: "options", name: "Options", type: { kind: "array", of: "string" } },
        ] },
        { id: "onStarted", displayName: "On Started", pins: [] },
      ],
      functions: [
        { id: "chooseOption", displayName: "Choose Option", call: "chooseOption", pure: false, latent: true,
          inputs: [{ id: "index", name: "Index", type: "int", default: 0 }], outputs: [{ id: "chosen", name: "Chosen", type: "bool" }] },
        { id: "getFlag", displayName: "Get Flag", category: "Flags", call: "getFlag", pure: true, latent: false,
          inputs: [], outputs: [{ id: "value", name: "Value", type: "bool" }] },
      ],
    }]);
    const manifest = { ...createDefaultExtensionSettings({ extensionGuid: GUID, displayName: "Dialogue" }), contributes: normalized };
    expect(decodeExtensionSettings(encodeExtensionSettings(manifest)).contributes).toEqual(normalized);
    // A class may declare no members at all.
    expect(contributes(player()).classes).toEqual([{ id: "DialoguePlayer", displayName: "Dialogue Player", properties: [], events: [], functions: [] }]);
  });

  it.each([
    ["an id that is not a class id", player({ id: "Dialogue-Player" }), "Class id Dialogue-Player must start with a letter or _ and use letters, digits and _."],
    ["an id starting with a digit", player({ id: "2D" }), "Class id 2D must start with a letter or _ and use letters, digits and _."],
    ["a member id that is not an identifier", player({ events: [{ id: "on-line", displayName: "On Line" }] }), "Class DialoguePlayer event id on-line must be a JavaScript identifier."],
    ["a property and an event with one id", player({ properties: [{ id: "line", displayName: "Line", type: "string" }], events: [{ id: "line", displayName: "On Line" }] }), "Class DialoguePlayer has duplicate member ids."],
    ["a function and an event with one id", player({ functions: [{ id: "advance", displayName: "Advance", call: "advance" }], events: [{ id: "advance", displayName: "On Advance" }] }), "Class DialoguePlayer has duplicate member ids."],
    ["two members whose names give one runtime key", player({
      properties: [{ id: "speaker", displayName: "Current Speaker", type: "string" }],
      functions: [{ id: "getSpeaker", displayName: "Current_Speaker", call: "getSpeaker", pure: true, outputs: [{ id: "name", name: "Name", type: "string" }] }],
    }), "Class DialoguePlayer has two members named Current_Speaker."],
    ["a function call that is not an identifier", player({ functions: [{ id: "advance", displayName: "Advance", call: "a.b" }] }), "Class DialoguePlayer function advance call must name a game library export."],
    ["a pure, latent function", player({ functions: [{ id: "advance", displayName: "Advance", call: "advance", pure: true, latent: true, outputs: [{ id: "ok", name: "OK", type: "bool" }] }] }), "Class DialoguePlayer function advance cannot be both pure and latent."],
    ["a pure function without outputs", player({ functions: [{ id: "advance", displayName: "Advance", call: "advance", pure: true }] }), "Class DialoguePlayer function advance is pure, so it needs an output."],
    ["a function with one pin id twice", player({ functions: [{ id: "advance", displayName: "Advance", call: "advance", inputs: [{ id: "x", name: "X", type: "int" }], outputs: [{ id: "x", name: "Y", type: "int" }] }] }), "Class DialoguePlayer function advance has duplicate pin ids."],
    // Generated function graphs wire Input and Output by pin name.
    ["a function with one pin name twice", player({ functions: [{ id: "advance", displayName: "Advance", call: "advance", inputs: [{ id: "x", name: "Value", type: "int" }], outputs: [{ id: "y", name: "Value", type: "int" }] }] }), "Class DialoguePlayer function advance has two pins named Value."],
    // Its exec rows are the generated function's pins named exec and then.
    ["a function input named exec", player({ functions: [{ id: "advance", displayName: "Advance", call: "advance", inputs: [{ id: "step", name: "exec", type: "int" }] }] }), "Class DialoguePlayer function advance pin step cannot be named exec or then."],
    ["a function output named then", player({ functions: [{ id: "advance", displayName: "Advance", call: "advance", outputs: [{ id: "next", name: "then", type: "bool" }] }] }), "Class DialoguePlayer function advance pin next cannot be named exec or then."],
    ["an event with one pin name twice", player({ events: [{ id: "onLine", displayName: "On Line", pins: [{ id: "a", name: "Text", type: "string" }, { id: "b", name: "Text", type: "string" }] }] }), "Class DialoguePlayer event onLine has two pins named Text."],
    ["a function input default of the wrong type", player({ functions: [{ id: "choose", displayName: "Choose", call: "choose", inputs: [{ id: "index", name: "Index", type: "int", default: "0" }] }] }), "Class DialoguePlayer function choose input index has a default that does not match its type."],
    ["an event pin with a default", player({ events: [{ id: "onLine", displayName: "On Line", pins: [{ id: "text", name: "Text", type: "string", default: "" }] }] }), "Class DialoguePlayer event onLine pin text cannot have a default."],
    ["an event pin of an unknown type", player({ events: [{ id: "onLine", displayName: "On Line", pins: [{ id: "who", name: "Who", type: "actor" }] }] }), "Class DialoguePlayer event onLine pin who has an unknown type: actor. Use a built-in pin type, object, asset, enum or array."],
    ["an object property without a class", player({ properties: [{ id: "owner", displayName: "Owner", type: "object" }] }), "Class DialoguePlayer property owner needs a class."],
    ["an asset property without an assetType", player({ properties: [{ id: "speaker", displayName: "Speaker", type: "asset" }] }), "Class DialoguePlayer property speaker needs an assetType."],
    ["an enum property without an enum", player({ properties: [{ id: "state", displayName: "State", type: "enum" }] }), "Class DialoguePlayer property state needs an enum."],
    ["an array of arrays", player({ properties: [{ id: "grid", displayName: "Grid", type: "array", of: { type: "array", of: "int" } }] }), "Class DialoguePlayer property grid: an array cannot hold arrays."],
    ["an asset type of its own that is Editor Only", player({ properties: [{ id: "notes", displayName: "Notes", type: "asset", assetType: "notes" }] }), "Class DialoguePlayer property notes names the asset type notes, which is Editor Only and never reaches games."],
    ["an enum that is neither its own nor a guid", player({ functions: [{ id: "mood", displayName: "Mood", call: "mood", pure: true, outputs: [{ id: "mood", name: "Mood", type: "enum", enum: "mood" }] }] }), "Class DialoguePlayer function mood pin mood names an unknown enum: mood."],
    ["a required property with a default", player({ properties: [{ id: "name", displayName: "Name", type: "string", required: true, default: "" }] }), "Class DialoguePlayer property name cannot be both required and have a default."],
    ["a property default of the wrong type", player({ properties: [{ id: "count", displayName: "Count", type: "int", default: "3" }] }), "Class DialoguePlayer property count has a default that does not match its type."],
    ["a default on a vector property", player({ properties: [{ id: "at", displayName: "At", type: "vec3", default: 0 }] }), "Class DialoguePlayer property at has a default that does not match its type."],
    ["a default on an asset property", player({ properties: [{ id: "speaker", displayName: "Speaker", type: "asset", assetType: "speaker", default: "guid" }] }), "Class DialoguePlayer property speaker has a default that does not match its type."],
    ["a default on an array property", player({ properties: [{ id: "lines", displayName: "Lines", type: "array", of: "string", default: "a" }] }), "Class DialoguePlayer property lines has a default that does not match its type."],
    ["an enum default that is not one of its members", player({ properties: [{ id: "state", displayName: "State", type: "enum", enum: "dialogueState", default: "Choice" }] }), "Class DialoguePlayer property state has a default that does not match its type."],
    ["two classes with one id", [player(), player()], "Extension class ids must be unique."],
  ])("reject %s", (_name, value, message) => {
    expect(() => contributes(...(Array.isArray(value) ? value : [value]))).toThrow(message);
  });

  it("take a guid-like enum it cannot check, with any member name as the default", () => {
    const [property] = contributes(player({ properties: [
      { id: "channel", displayName: "Channel", type: "enum", enum: "engine:collisionChannel", default: "Pawn" },
    ] })).classes![0]!.properties;
    expect(property).toEqual({ id: "channel", displayName: "Channel", type: { kind: "enum", enum: "engine:collisionChannel" }, required: false, default: "Pawn" });
  });
});

describe("extensionPinTypeSpec", () => {
  const extension = {
    extensionGuid: GUID,
    contributes: normalizeExtensionContributions({
      graphTypes: [{ id: "dialogue", displayName: "Dialogue", nodes: [{ id: "start", displayName: "Start", entry: true }] }],
      assetTypes: [...assetTypes, { id: "dialogue", title: "Dialogue", graph: "dialogue" }],
      enums,
    }),
  };

  it.each([
    ["a built-in type", "vec3", { typeId: "vec3" }],
    ["an object, by its class id as written", { kind: "object", class: "DialoguePlayer" }, { typeId: "object", typeClassId: "DialoguePlayer" }],
    ["one of its asset types, by header type", { kind: "asset", assetType: "speaker" }, { typeId: "asset", typeClassId: `extension.${GUID}.speaker` }],
    ["one of its graph asset types, by header type", { kind: "asset", assetType: "dialogue" }, { typeId: "asset", typeClassId: `extension.${GUID}.dialogue.graph` }],
    ["another asset type, as written", { kind: "asset", assetType: "Texture" }, { typeId: "asset", typeClassId: "Texture" }],
    ["one of its enums, by the generated guid", { kind: "enum", enum: "dialogueState" }, { typeId: "enum", typeClassId: extensionGeneratedGuid(GUID, "enum", "dialogueState") }],
    ["another enum, as written", { kind: "enum", enum: "engine:collisionChannel" }, { typeId: "enum", typeClassId: "engine:collisionChannel" }],
    ["an array of strings", { kind: "array", of: "string" }, { typeId: "string", container: "array" }],
    ["an array of its enum", { kind: "array", of: { kind: "enum", enum: "dialogueState" } }, { typeId: "enum", typeClassId: extensionGeneratedGuid(GUID, "enum", "dialogueState"), container: "array" }],
  ] as const)("resolves %s", (_name, type, spec) => {
    expect(extensionPinTypeSpec(type, extension)).toEqual(spec);
  });
});
