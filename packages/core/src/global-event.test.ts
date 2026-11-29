import { describe, expect, it } from "vitest";
import { createDefaultGlobalEventPayload, normalizeGlobalEventPayload, uniqueGlobalEventFieldNames } from "./global-event";

describe("Global Event payload", () => {
  it("starts named after its asset with no fields", () => {
    expect(createDefaultGlobalEventPayload(" Score Changed ")).toEqual({ name: "Score Changed", fields: [] });
    expect(createDefaultGlobalEventPayload("  ")).toEqual({ name: "Global Event", fields: [] });
  });

  it("keeps typed fields in order with their ids and only the keys their type uses", () => {
    expect(normalizeGlobalEventPayload({
      name: "Hit",
      fields: [
        { id: " f1 ", name: "Amount", typeId: "float", typeClassId: " ", keyTypeId: "string" },
        { id: "f2", name: "Targets", typeId: "object", typeClassId: " Actor ", container: "array" },
        { id: "f3", name: "Scores", typeId: "int", container: "map", keyTypeId: "string" },
        { id: "f4", name: "Done", typeId: "delegate", signature: [{ typeId: "bool" }] },
      ],
    })).toEqual({
      name: "Hit",
      fields: [
        { id: "f1", name: "Amount", typeId: "float" },
        { id: "f2", name: "Targets", typeId: "object", typeClassId: "Actor", container: "array" },
        { id: "f3", name: "Scores", typeId: "int", container: "map", keyTypeId: "string" },
        { id: "f4", name: "Done", typeId: "delegate", signature: [{ typeId: "bool" }] },
      ],
    });
  });

  it("drops fields without an id or a value type, or repeating an id, and falls back to the asset name", () => {
    expect(normalizeGlobalEventPayload({ fields: [
      { id: "go", name: "Go", typeId: "exec" }, { id: "n", name: "Nothing" }, { name: "No Id", typeId: "int" },
      { id: "a", name: "A", typeId: "int" }, { id: "a", name: "Again", typeId: "bool" }, "bad", null,
    ] }, "Ping")).toEqual({ name: "Ping", fields: [{ id: "a", name: "A", typeId: "int" }] });
    expect(normalizeGlobalEventPayload(undefined)).toEqual({ name: "Global Event", fields: [] });
  });

  it("makes field names unique and never empty, so each reads clearly on its pin", () => {
    expect(uniqueGlobalEventFieldNames(["Score", " Score ", "", "", "Score_1"])).toEqual(["Score", "Score_1", "NewField", "NewField_1", "Score_2"]);
    expect(normalizeGlobalEventPayload({ name: "P", fields: [{ id: "x", name: "A", typeId: "int" }, { id: "y", name: "A", typeId: "bool" }] }).fields)
      .toEqual([{ id: "x", name: "A", typeId: "int" }, { id: "y", name: "A_1", typeId: "bool" }]);
  });
});
