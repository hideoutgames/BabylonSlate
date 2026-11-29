import { describe, expect, it } from "vitest";
import { createDefaultGlobalEventPayload, normalizeGlobalEventPayload, uniqueGlobalEventFieldNames } from "./global-event";

describe("Global Event payload", () => {
  it("starts named after its asset with no fields", () => {
    expect(createDefaultGlobalEventPayload(" Score Changed ")).toEqual({ name: "Score Changed", fields: [] });
    expect(createDefaultGlobalEventPayload("  ")).toEqual({ name: "Global Event", fields: [] });
  });

  it("keeps typed fields in order with only the keys their type uses", () => {
    expect(normalizeGlobalEventPayload({
      name: "Hit",
      fields: [
        { name: "Amount", typeId: "float", typeClassId: " ", keyTypeId: "string" },
        { name: "Targets", typeId: "object", typeClassId: " Actor ", container: "array" },
        { name: "Scores", typeId: "int", container: "map", keyTypeId: "string" },
        { name: "Done", typeId: "delegate", signature: [{ typeId: "bool" }] },
      ],
    })).toEqual({
      name: "Hit",
      fields: [
        { name: "Amount", typeId: "float" },
        { name: "Targets", typeId: "object", typeClassId: "Actor", container: "array" },
        { name: "Scores", typeId: "int", container: "map", keyTypeId: "string" },
        { name: "Done", typeId: "delegate", signature: [{ typeId: "bool" }] },
      ],
    });
  });

  it("drops fields without a value type, and falls back to the asset name", () => {
    expect(normalizeGlobalEventPayload({ fields: [{ name: "Go", typeId: "exec" }, { name: "Nothing" }, "bad", null] }, "Ping"))
      .toEqual({ name: "Ping", fields: [] });
    expect(normalizeGlobalEventPayload(undefined)).toEqual({ name: "Global Event", fields: [] });
  });

  it("makes field names unique and never empty, so each keeps its own pin and value", () => {
    expect(uniqueGlobalEventFieldNames(["Score", " Score ", "", "", "Score_1"])).toEqual(["Score", "Score_1", "NewField", "NewField_1", "Score_2"]);
    expect(normalizeGlobalEventPayload({ name: "P", fields: [{ name: "A", typeId: "int" }, { name: "A", typeId: "bool" }] }).fields)
      .toEqual([{ name: "A", typeId: "int" }, { name: "A_1", typeId: "bool" }]);
  });
});
