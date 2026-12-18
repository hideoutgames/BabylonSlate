import { arrayOf, assetRef, BOOL, EXEC, pin, STRING, structRef, type NodeDefinition } from "@haptic/scripting";

function dataDefinitionGuidOf(properties: Record<string, unknown>): string {
  return typeof properties.definitionGuid === "string" ? properties.definitionGuid.trim() : "";
}

/** Input pin whose authored literal types an Unknown read's Value. */
export const DATA_DEFINITION_PIN_ID = "definition";

/** The Data Definition picked on an Unknown read's Data Definition pin. */
export function dataDefinitionPinGuid(properties: Record<string, unknown>): string {
  const picked = properties[`default:${DATA_DEFINITION_PIN_ID}`];
  return typeof picked === "string" ? picked.trim() : "";
}

// An empty pick is reported by the editor's `data.missing_definition` error, so `pin.missing_input` does not report it again.
const definitionPin = () => ({ ...pin(DATA_DEFINITION_PIN_ID, "Data Definition", "in", assetRef("DataDefinition")), emptyIsValue: true });
/** A Data Tree input: with none the node finds nothing (`whenEmpty`). */
const treePin = (whenEmpty = "finds nothing") => ({ ...pin("tree", "Tree", "in", assetRef("DataTree")), whenEmpty });

/** Data Definitions supply typed values; trees are navigated by exact name paths. */
export const dataNodes: NodeDefinition[] = [
  {
    id: "data.readEntryAsync", title: "Read Unknown Data Entry (Async)", category: "data", latent: true,
    searchAliases: ["data tree", "load data", "record", "configuration", "read data entry async"],
    pins: properties => [
      pin("execIn", "Exec", "in", EXEC), pin("completed", "Completed", "out", EXEC), pin("failed", "Failed", "out", EXEC),
      treePin("reads nothing and runs Failed"), pin("entryPath", "Entry Path", "in", STRING), definitionPin(),
      pin("value", "Value", "out", structRef(dataDefinitionPinGuid(properties))), pin("found", "Found", "out", BOOL), pin("error", "Error", "out", STRING),
    ],
    codegen: ctx => {
      const result = ctx.output("value");
      const error = ctx.output("error");
      const found = ctx.output("found");
      const definition = JSON.stringify(dataDefinitionPinGuid(ctx.node.properties));
      ctx.emit(`${error} = "";`);
      ctx.emit(`try { ${result} = (yield ctx.readDataEntryAsync(${ctx.input("tree")}, ${ctx.input("entryPath")}, ${definition})); } catch (error) { if (error?.name === "AbortError") throw error; ${result} = null; ${error} = error instanceof Error ? error.message : String(error); }`);
      // A missing entry reads as a new value of the Data Definition, as Read Data Entry's does.
      ctx.emit(`${found} = ${result} !== null;`);
      ctx.emit(`if (!${found}) ${result} = ctx.data.defaultEntry(${definition});`);
      ctx.branch?.(`${error} === ""`, "Completed", "Failed");
    },
  },
  {
    id: "data.readEntry",
    title: "Read Data Entry",
    category: "data",
    searchAliases: ["data tree", "record", "configuration"],
    pure: true,
    pins: (properties) => [
      treePin(),
      pin("entryPath", "Entry Path", "in", STRING),
      pin("value", "Value", "out", structRef(dataDefinitionGuidOf(properties))),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => {
      const definition = JSON.stringify(dataDefinitionGuidOf(ctx.node.properties));
      const args = `${ctx.input("tree")}, ${ctx.input("entryPath")}, ${definition}`;
      // A missing entry reads as a new value of the Data Definition: every field at its default.
      return { value: `(ctx.data.readEntry(${args}) ?? ctx.data.defaultEntry(${definition}))`, found: `ctx.data.canReadEntry(${args})` };
    },
  },
  {
    id: "data.readUnknownEntry",
    title: "Read Unknown Data Entry",
    category: "data",
    searchAliases: ["data tree", "record", "configuration", "dynamic"],
    pure: true,
    pins: (properties) => [
      treePin(),
      pin("entryPath", "Entry Path", "in", STRING),
      definitionPin(),
      pin("value", "Value", "out", structRef(dataDefinitionPinGuid(properties))),
      pin("found", "Found", "out", BOOL),
    ],
    // The picked literal, not the wire, both types Value and gates the read.
    codegen: (ctx) => {
      const definition = JSON.stringify(dataDefinitionPinGuid(ctx.node.properties));
      const args = `${ctx.input("tree")}, ${ctx.input("entryPath")}, ${definition}`;
      // A missing entry reads as a new value of the Data Definition: every field at its default.
      return { value: `(ctx.data.readEntry(${args}) ?? ctx.data.defaultEntry(${definition}))`, found: `ctx.data.canReadEntry(${args})` };
    },
  },
  ...(["getChildren", "getDescendants"] as const).map((operation): NodeDefinition => ({
    id: `data.${operation}`,
    title: operation === "getChildren" ? "Get Data Children" : "Get Data Descendants",
    category: "data",
    searchAliases: ["data tree", "entries", "hierarchy"],
    pure: true,
    pins: () => [
      treePin(),
      pin("entryPath", "Entry Path", "in", STRING),
      pin("paths", "Entry Paths", "out", arrayOf(STRING)),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => {
      const tree = ctx.input("tree");
      const path = ctx.input("entryPath");
      return {
        paths: `ctx.data.${operation}(${tree}, ${path})`,
        found: `((t, p) => (p === "" ? ctx.data.hasTree(t) : ctx.data.hasEntry(t, p)))(${tree}, ${path})`,
      };
    },
  })),
  {
    id: "data.getParent",
    title: "Get Data Parent",
    category: "data",
    searchAliases: ["data tree", "entries", "hierarchy"],
    pure: true,
    pins: () => [
      treePin(),
      pin("entryPath", "Entry Path", "in", STRING),
      pin("parentPath", "Parent Path", "out", STRING),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => {
      const args = `${ctx.input("tree")}, ${ctx.input("entryPath")}`;
      return { parentPath: `(ctx.data.getParent(${args}) ?? "")`, found: `ctx.data.hasEntry(${args})` };
    },
  },
];
