import {
  arrayOf, assetRef, EXEC, INT, pin, STRING, structRef,
  type CodegenContext, type NodeDefinition,
} from "@haptic/scripting";

const TREE = assetRef("DataTree");
const PATHS = arrayOf(STRING);
/** Failure is the Failed pin and Error, as on every latent node. */
const resultPins = () => [
  pin("execIn", "Exec", "in", EXEC),
  pin("completed", "Completed", "out", EXEC), pin("failed", "Failed", "out", EXEC),
  pin("error", "Error", "out", STRING),
];
// With no Data Tree the editor finds no tree to read or change: the node runs Failed.
const treePin = () => ({ ...pin("tree", "Data Tree", "in", TREE), whenEmpty: "runs Failed" });
const pathPin = (id = "entryPath", label = "Entry Path", root = false) => pin(id, label, "in", STRING, "data", root, root ? "" : undefined);
const definitionGuid = (properties: Record<string, unknown>): string =>
  typeof properties.definitionGuid === "string" ? properties.definitionGuid.trim() : "";
const definitionLiteral = (ctx: CodegenContext) => JSON.stringify(definitionGuid(ctx.node.properties));
const hasValues = (properties: Record<string, unknown>) => !!definitionGuid(properties) && properties.definitionMode !== "none";

function emitResult(ctx: CodegenContext, call: string, fallback: string): void {
  const result = `${ctx.output("value")}_result`;
  ctx.emit(`const ${result} = (yield ctx.editorData.${call});`);
  ctx.emit(`${ctx.output("error")} = ${result}.error;`);
  ctx.emit(`${ctx.output("value")} = ${result}.value ?? ${fallback};`);
  ctx.branch?.(`${result}.success`, "Completed", "Failed");
}
const common = { category: "editor", editorOnly: true, latent: true } as const;

export const editorDataNodes: NodeDefinition[] = [
  {
    ...common, id: "editorData.listTrees", title: "List Data Trees",
    pins: () => [...resultPins(), pin("value", "Data Trees", "out", arrayOf(TREE))],
    codegen: (ctx) => emitResult(ctx, `listTrees(${definitionLiteral(ctx)})`, "[]"),
  },
  {
    ...common, id: "editorData.readTree", title: "Read Editable Data Tree",
    pins: () => [...resultPins(), treePin(), pin("value", "Entry Paths", "out", PATHS)],
    codegen: (ctx) => emitResult(ctx, `readTree(${ctx.input("tree")})`, "[]"),
  },
  {
    ...common, id: "editorData.readEntry", title: "Read Editable Data Entry",
    pins: (properties) => [...resultPins(), treePin(), pathPin(), pin("value", "Value", "out", structRef(definitionGuid(properties)))],
    codegen: (ctx) => emitResult(ctx, `readEntry(${ctx.input("tree")}, ${ctx.input("entryPath")}, ${definitionLiteral(ctx)})`, "{}"),
  },
  ...(["getChildren", "getDescendants"] as const).map((method): NodeDefinition => ({
    ...common, id: `editorData.${method}`, title: method === "getChildren" ? "Get Editable Data Children" : "Get Editable Data Descendants",
    pins: () => [...resultPins(), treePin(), pathPin("entryPath", "Entry Path", true), pin("value", "Entry Paths", "out", PATHS)],
    codegen: (ctx) => emitResult(ctx, `${method}(${ctx.input("tree")}, ${ctx.input("entryPath")})`, "[]"),
  })),
  {
    ...common, id: "editorData.getParent", title: "Get Editable Data Parent",
    pins: () => [...resultPins(), treePin(), pathPin(), pin("value", "Parent Path", "out", STRING)],
    codegen: (ctx) => emitResult(ctx, `getParent(${ctx.input("tree")}, ${ctx.input("entryPath")})`, '""'),
  },
  {
    ...common, id: "editorData.createTree", title: "Create Data Tree",
    pins: () => [...resultPins(), pin("name", "Name", "in", STRING), pin("folder", "Folder", "in", STRING, "data", true, ""), pin("value", "Data Tree", "out", TREE)],
    codegen: (ctx) => emitResult(ctx, `createTree(${ctx.input("name")}, ${definitionGuid(ctx.node.properties) ? definitionLiteral(ctx) : "null"}, ${ctx.input("folder")})`, '""'),
  },
  {
    ...common, id: "editorData.addEntry", title: "Add Data Entry",
    pins: (properties) => [...resultPins(), treePin(), pathPin("parentPath", "Parent Path", true), pin("name", "Name", "in", STRING),
      ...(hasValues(properties) ? [pin("values", "Values", "in", structRef(definitionGuid(properties)))] : []), pin("value", "Entry Path", "out", STRING)],
    codegen: (ctx) => {
      const properties = ctx.node.properties;
      const definition = properties.definitionMode === "none" ? "null" : properties.definitionMode === "inherit" || (!definitionGuid(properties) && properties.definitionMode !== "override") ? "undefined" : definitionLiteral(ctx);
      emitResult(ctx, `addEntry(${ctx.input("tree")}, ${ctx.input("parentPath")}, ${ctx.input("name")}, ${definition}, ${hasValues(properties) ? ctx.input("values") : "undefined"})`, '""');
    },
  },
  {
    ...common, id: "editorData.updateEntry", title: "Update Data Entry",
    pins: (properties) => [...resultPins(), treePin(), pathPin(), pin("values", "Values", "in", structRef(definitionGuid(properties))), pin("value", "Entry Path", "out", STRING)],
    codegen: (ctx) => emitResult(ctx, `updateEntry(${ctx.input("tree")}, ${ctx.input("entryPath")}, ${definitionLiteral(ctx)}, ${ctx.input("values")})`, '""'),
  },
  {
    ...common, id: "editorData.removeEntry", title: "Remove Data Subtree",
    pins: () => [...resultPins(), treePin(), pathPin(), pin("value", "Entry Path", "out", STRING)],
    codegen: (ctx) => emitResult(ctx, `removeEntry(${ctx.input("tree")}, ${ctx.input("entryPath")})`, '""'),
  },
  {
    ...common, id: "editorData.moveEntry", title: "Move Data Subtree",
    pins: () => [...resultPins(), treePin(), pathPin(), pathPin("newParentPath", "New Parent Path", true), pin("index", "Index", "in", INT, "data", true, -1), pin("value", "Entry Path", "out", STRING)],
    codegen: (ctx) => emitResult(ctx, `moveEntry(${ctx.input("tree")}, ${ctx.input("entryPath")}, ${ctx.input("newParentPath")}, ((i) => (i === -1 ? undefined : i))(${ctx.input("index")}))`, '""'),
  },
  {
    ...common, id: "editorData.reorderChildren", title: "Reorder Data Children",
    pins: () => [...resultPins(), treePin(), pathPin("parentPath", "Parent Path", true), pin("entryPaths", "Entry Paths", "in", PATHS, "data", true, []), pin("value", "Data Tree", "out", TREE)],
    codegen: (ctx) => emitResult(ctx, `reorderChildren(${ctx.input("tree")}, ${ctx.input("parentPath")}, ${ctx.input("entryPaths")})`, '""'),
  },
];
