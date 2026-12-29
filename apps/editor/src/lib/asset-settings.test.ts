import { describe, expect, it } from "vitest";
import {
  patchTextureSampler,
  addEnumMember,
  addScriptInterfaceMethod,
  addStructureField,
  duplicateEnumMember,
  duplicateScriptInterfaceMethod,
  enumMemberReplacement,
  moveEnumMember,
  patchEnumMember,
  patchScriptInterfaceMethod,
  patchStructureField,
  patchTextureUsage,
  applyTextureDownsampleChange,
  applyTextureUsageChange,
  textureDownsampleSelectValue,
  patchTextureDownsample,
  removeEnumMember,
  removeScriptInterfaceMethod,
  removeStructureField,
  enumMemberNameError,
  structureFieldNameError,
  scriptInterfaceMethodNameError,
} from "./asset-settings";

describe("asset settings payloads", () => {
  it("writes a Texture's sampler setting, and nothing at its default", () => {
    const clamped = patchTextureSampler({ usage: "albedo" }, "wrapU", "clamp");
    expect(clamped).toEqual({ usage: "albedo", wrapU: "clamp" });
    expect(patchTextureSampler(clamped, "mipmaps", "off")).toEqual({ usage: "albedo", wrapU: "clamp", mipmaps: "off" });
    expect(patchTextureSampler(clamped, "wrapU", "repeat")).toEqual({ usage: "albedo" });
    expect(patchTextureSampler({ mipmaps: "on" }, "mipmaps", "auto")).toEqual({});
  });

  it("appends, patches, reorders, and removes enum members", () => {
    let asset = addEnumMember({
      kind: "enum",
      guid: "e1",
      name: "Colors",
      members: [{ name: "None", value: 0 }],
    });
    // A new member gets an id of its own, which stored values name it by.
    expect(asset.members).toEqual([
      { name: "None", value: 0 },
      { id: expect.any(String), name: "NewMember", value: 1 },
    ]);
    const id = asset.members[1]!.id;
    asset = patchEnumMember(asset, 1, { name: "Red" });
    asset = moveEnumMember(asset, 1, -1);
    expect(asset.members.map((member) => member.name)).toEqual(["Red", "None"]);
    asset = removeEnumMember(asset, "None");
    expect(asset.members).toEqual([{ id, name: "Red", value: 1 }]);
  });

  it.each<[string, string[], number, string | null]>([
    ["a later member: the first member's id", ["Idle", "Walk", "Run"], 2, "m-idle"],
    ["the first member: the new first member's id", ["Idle", "Walk", "Run"], 0, "m-walk"],
    ["the last remaining member: none", ["Idle"], 0, null],
  ])("replaces values of a removed enum member with %s", (_label, names, index, expected) => {
    const asset = { kind: "enum" as const, guid: "e1", name: "Moves", members: names.map((name, value) => ({ id: `m-${name.toLowerCase()}`, name, value })) };
    expect(enumMemberReplacement(asset, index)).toBe(expected);
  });

  it("keeps a new enum member inside the byte range once 255 is taken", () => {
    const asset = addEnumMember({
      kind: "enum",
      guid: "e1",
      name: "Flags",
      members: [{ name: "Zero", value: 0 }, { name: "Last", value: 255 }],
    });
    expect(asset.members.at(-1)?.value).toBe(1);
  });

  it("duplicates an enum member with the lowest free byte once 255 is taken, and a free name", () => {
    const asset = duplicateEnumMember(
      { kind: "enum", guid: "e1", name: "Flags", members: [{ name: "Zero", value: 0 }, { name: "Zero_1", value: 1 }, { name: "Last", value: 255 }] },
      0,
    );
    expect(asset.members).toEqual([
      { name: "Zero", value: 0 },
      // The copy is a member of its own: values naming the original keep naming it.
      { id: expect.any(String), name: "Zero_2", value: 2 },
      { name: "Zero_1", value: 1 },
      { name: "Last", value: 255 },
    ]);
  });

  it("duplicates a ScriptInterface method with pins of its own", () => {
    const source = {
      kind: "scriptInterface" as const,
      guid: "i1",
      name: "IHit",
      methods: [{ id: "OnHit", name: "OnHit", pins: [{ name: "Amount", typeId: "float", direction: "in" as const }] }],
    };
    const asset = duplicateScriptInterfaceMethod(source, 0);
    expect(asset.methods.map((method) => method.name)).toEqual(["OnHit", "OnHit_1"]);
    expect(asset.methods[1]!.pins).toEqual(source.methods[0]!.pins);
    expect(asset.methods[1]!.pins[0]).not.toBe(source.methods[0]!.pins[0]);
  });

  it("appends, patches, and removes structure fields including defaults", () => {
    let asset = addStructureField({
      kind: "structure",
      guid: "s1",
      name: "Stats",
      fields: [],
    });
    expect(asset.fields).toEqual([{ id: expect.any(String), name: "NewField", typeId: "float" }]);
    const id = asset.fields[0]!.id;
    asset = patchStructureField(asset, 0, {
      name: "Health",
      typeId: "int",
      defaultValue: "100",
    });
    expect(asset.fields[0]).toEqual({
      id,
      name: "Health",
      typeId: "int",
      defaultValue: "100",
    });
    asset = removeStructureField(asset, id!);
    expect(asset.fields).toEqual([]);
  });

  it("retains field identity across repeated renames and creates distinct fields", () => {
    let asset = patchStructureField({
      kind: "structure", guid: "stats", name: "Stats",
      fields: [{ id: "Health", name: "Health", typeId: "int" }],
    }, 0, { name: "HitPoints" });
    asset = patchStructureField(asset, 0, { name: "HP" });
    expect(asset.fields[0]).toEqual({ id: "Health", name: "HP", typeId: "int" });
    asset = addStructureField(addStructureField(asset));
    expect(asset.fields.map((field) => field.name)).toEqual(["HP", "NewField", "NewField_1"]);
    expect(new Set(asset.fields.map((field) => field.id)).size).toBe(3);
  });

  it("appends, patches pin rows on, and removes ScriptInterface methods", () => {
    let asset = addScriptInterfaceMethod({
      kind: "scriptInterface",
      guid: "i1",
      name: "Interactable",
      methods: [],
    });
    expect(asset.methods).toHaveLength(1);
    expect(asset.methods[0]?.name).toBe("NewMethod");
    expect(asset.methods[0]?.pins).toEqual([]);
    const hit = {
      name: "hit",
      typeId: "object",
      typeClassId: "Actor",
      direction: "out" as const,
    };
    asset = patchScriptInterfaceMethod(addScriptInterfaceMethod(asset), 1, {
      name: "Interact",
      pins: [hit],
    });
    expect(asset.methods).toEqual([
      // Each new method gets its own id, which implementations and Call Interface nodes store.
      { id: expect.any(String), name: "NewMethod", pins: [] },
      { id: expect.any(String), name: "Interact", pins: [hit] },
    ]);
    asset = removeScriptInterfaceMethod(asset, asset.methods[0]!.id);
    expect(asset.methods).toEqual([{ id: expect.any(String), name: "Interact", pins: [hit] }]);
  });

  it("patches texture usage without dropping compression state", () => {
    const next = patchTextureUsage(
      { compressionState: "compressed", usage: "albedo" },
      "pixelArt",
    );
    expect(next).toEqual({
      compressionState: "compressed",
      usage: "pixelArt",
    });
  });

  it("re-encodes when Usage needs an encode the Texture may lack: from an uncompressed Usage, into or out of Particle, or where its mipmaps average otherwise", () => {
    const requeues = (from: string, to: string) =>
      applyTextureUsageChange({ usage: from, compressionState: "compressed" }, to);
    expect(requeues("albedo", "particle")).toEqual({
      payload: { usage: "particle", compressionState: "compressed" },
      shouldRequeue: true,
    });
    expect(requeues("pixelArt", "particle").shouldRequeue).toBe(true);
    expect(requeues("particle", "normal").shouldRequeue).toBe(true);
    // Leaving to an uncompressed Usage has nothing to encode.
    expect(requeues("particle", "pixelArt").shouldRequeue).toBe(false);
    // A Texture that stayed uncompressed until now has no encode to draw.
    expect(requeues("pixelArt", "albedo").shouldRequeue).toBe(true);
    // Mipmaps of color and of data are not alike.
    expect(requeues("albedo", "normal").shouldRequeue).toBe(true);
    expect(requeues("orm", "albedo").shouldRequeue).toBe(true);
    expect(requeues("normal", "orm").shouldRequeue).toBe(false);
    expect(requeues("particle", "particle").shouldRequeue).toBe(false);
  });

  it("patches per-asset texture downsample and requeues compressible usages", () => {
    expect(patchTextureDownsample({ usage: "albedo" }, 4)).toEqual({
      usage: "albedo",
      downsample: 4,
    });
    expect(textureDownsampleSelectValue({ usage: "albedo" })).toBe("1");
    expect(
      textureDownsampleSelectValue({ usage: "albedo", downsample: 4 }),
    ).toBe("4");
    expect(applyTextureDownsampleChange({ usage: "albedo" }, "4")).toEqual({
      payload: { usage: "albedo", downsample: 4 },
      shouldRequeue: true,
    });
    expect(applyTextureDownsampleChange({ usage: "pixelArt" }, "4")).toEqual({
      payload: { usage: "pixelArt", downsample: 4 },
      shouldRequeue: false,
    });
  });

  it("adds members under names no other member has", () => {
    const colors = addEnumMember(addEnumMember({ kind: "enum", guid: "e1", name: "Colors", members: [] }));
    expect(colors.members.map((member) => member.name)).toEqual(["NewMember", "NewMember_1"]);
    const usable = addScriptInterfaceMethod(addScriptInterfaceMethod({ kind: "scriptInterface", guid: "i1", name: "Usable", methods: [] }));
    expect(usable.methods.map((method) => method.name)).toEqual(["NewMethod", "NewMethod_1"]);
  });

  it.each([
    // The game compares Enum values by member name, exactly (stored values are member ids).
    ["enum", "Green", null],
    ["enum", "Red", 'A member named "Red" already exists.'],
    ["enum", "red", null],
    ["enum", " ", "Enter a member name."],
    ["enum", "Hit/Me:now", null],
    // The member being renamed may keep its own name.
    ["enum", "Blue", null],
    // Structure fields are value keys and Make/Break pins.
    ["structure", "Health", 'A field named "Health" already exists.'],
    ["structure", "", "Enter a field name."],
    ["structure", "Hit/Me:now", null],
    // Interface methods are handler keys; implementing functions export under jsIdent(name).
    ["interface", "Use", 'A method named "Use" already exists.'],
    ["interface", "Hit/Me", '"Hit/Me" and "Hit_Me" are both Hit_Me in scripts. Use a different name.'],
    ["interface", "Hit:Me:now", null],
    ["interface", "", "Enter a method name."],
  ] as const)("names a %s member %j → %j", (kind, name, expected) => {
    const error = kind === "enum"
      ? enumMemberNameError({ kind: "enum", guid: "e", name: "Colors", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] }, 1, name)
      : kind === "structure"
        ? structureFieldNameError({ kind: "structure", guid: "s", name: "Stats", fields: [{ id: "h", name: "Health", typeId: "int" }, { id: "m", name: "Mana", typeId: "int" }] }, 1, name)
        : scriptInterfaceMethodNameError({ kind: "scriptInterface", guid: "i", name: "Usable", methods: [{ id: "Use", name: "Use", pins: [] }, { id: "Hit_Me", name: "Hit_Me", pins: [] }, { id: "Drop", name: "Drop", pins: [] }] }, 2, name);
    expect(error).toBe(expected);
  });
});
