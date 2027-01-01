import { normalizeTag, normalizeTagRegistry, type TagRegistry } from "@haptic/core";
import type { LogicGraph } from "./ir";
import type { CodegenContext } from "./node-registry";
import type { PinType } from "./types";

export function tagCasesOf(properties: Record<string, unknown>): number[] {
  const cases = Array.isArray(properties.cases) ? properties.cases : [];
  return [...new Set(cases.map(normalizeTag).filter((tag) => tag !== 0))];
}

/**
 * Module-scope constant holding a switch / select case list, so each
 * evaluation passes one shared array instead of building a literal. The name
 * encodes the contents: equal lists share one declaration, and `var` lets
 * concatenated graph modules repeat it.
 */
export function tagCasesConstant(cases: readonly number[]): { name: string; declaration: string } {
  const name = `__tagCases_${cases.length ? cases.join("_") : "none"}`;
  return { name, declaration: `var ${name} = ${JSON.stringify(cases)};` };
}

export function tagCasePinId(tag: number): string {
  return `case:${tag}`;
}

export function tagOptionPinId(tag: number): string {
  return `option:${tag}`;
}

/** Assert Equal, whose report writes both values. */
export const ASSERT_EQUAL_NODE_TYPE = "debug.assertEqual";

/** A Tag, a TagContainer, or an Array or Map of them: values that hold tags by number. */
function holdsTags(type: PinType | undefined): boolean {
  if (type?.kind === "array") return holdsTags(type.element);
  if (type?.kind === "map") return holdsTags(type.key) || holdsTags(type.value);
  return type?.kind === "tag" || (type?.kind === "structRef" && type.guid === "engine:TagContainer");
}

/**
 * The function that gives a value of `type` with the path of each tag in it where the value holds its number; undefined
 * for a type without tags. A tag's number means nothing outside the project's list.
 */
export function tagTextFunction(type: PinType | undefined, hoist: (source: string) => void): string | undefined {
  if (!holdsTags(type)) return undefined;
  if (type?.kind !== "map") return "__tags.text";
  const keys = holdsTags(type.key), values = holdsTags(type.value), name = `__tagMapText${keys ? "K" : ""}${values ? "V" : ""}`;
  hoist(`var ${name} = (map) => __tags.mapText(map, ${keys}, ${values});`);
  return name;
}

/**
 * The text of an input that takes any value, as Print, Format String and Wildcard to String write it. A wire that
 * carries tags gives their paths. Once the type is no longer known, as after an Any pin or inside a Structure, the
 * number shows.
 */
export function anyInputText(ctx: Pick<CodegenContext, "input" | "hoist"> & Partial<Pick<CodegenContext, "inputType">>, pinName: string): string {
  const value = ctx.input(pinName), tagText = tagTextFunction(ctx.inputType?.(pinName), ctx.hoist);
  return `ctx.formatValue(${tagText ? `${tagText}(${value})` : value})`;
}

/**
 * Whether the module of `graph` needs `tagRuntimeSource`: for its Tag nodes, to write a tag as text (`anyInputText`,
 * Assert Equal), or, `traced`, to report the value of any pin that holds tags to the debugger.
 */
export function usesTagRuntime(graph: Pick<LogicGraph, "nodes" | "edges">, traced = false): boolean {
  if (graph.nodes.some((node) => node.typeId.startsWith("tags.") || (traced && node.pins.some((pin) => holdsTags(pin.type))))) return true;
  const typeOf = (nodeId: string, pinId: string) => graph.nodes.find((node) => node.id === nodeId)?.pins.find((pin) => pin.id === pinId)?.type;
  const asserts = new Set(graph.nodes.filter((node) => node.typeId === ASSERT_EQUAL_NODE_TYPE).map((node) => node.id));
  return graph.edges.some((edge) => (asserts.has(edge.targetNodeId) || typeOf(edge.targetNodeId, edge.targetPinId)?.kind === "boxedWildcard") &&
    holdsTags(typeOf(edge.sourceNodeId, edge.sourcePinId)));
}

/** Standalone numeric operations shared by Play and exported graph modules. */
export function tagRuntimeSource(registry: TagRegistry | undefined): string {
  const tags = normalizeTagRegistry(registry).tags;
  const parents = tags.map((tag) => [tag.id, tag.parentId]);
  const names = tags.map((tag) => [tag.id, tag.path]);
  // Graph documents concatenate event/function modules. A var declaration is
  // intentionally repeatable, with the same project registry for every graph.
  return `var __tags = (() => {
  const parents = new Map(${JSON.stringify(parents)});
  const names = new Map(${JSON.stringify(names)});
  const normalize = value => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 4294967295 ? value : 0;
  const entries = value => Array.isArray(value?.Tags) ? value.Tags : [];
  const container = value => ({ Tags: [...new Set(entries(value).map(normalize).filter(Boolean))] });
  const valid = value => parents.has(value);
  const match = (value, query, exact = false) => {
    if (!valid(value) || !valid(query)) return false;
    if (exact) return value === query;
    for (let remaining = parents.size; value && remaining > 0; remaining--) {
      if (value === query) return true;
      value = parents.get(value);
    }
    return false;
  };
  const has = (value, query, exact) => entries(value).some(tag => match(tag, query, exact));
  const select = (value, cases, exact = true) => {
    if (!valid(value)) return 0;
    if (exact) return cases.includes(value) ? value : 0;
    for (let remaining = parents.size; value && remaining > 0; remaining--) {
      if (cases.includes(value)) return value;
      value = parents.get(value);
    }
    return 0;
  };
  const text = value => Array.isArray(value) ? value.map(text) : value && typeof value === "object" ? { Tags: container(value).Tags.map(text) } : names.get(value) ?? "None";
  // Two tags the project no longer has both read None: the second keeps its number, so every entry shows.
  const mapText = (map, keys, values) => {
    if (!(map instanceof Map)) return map;
    const shown = new Map();
    for (const [key, value] of map) { const name = keys ? text(key) : key; shown.set(shown.has(name) ? key : name, values ? text(value) : value); }
    return shown;
  };
  return {
    normalize, container, valid, match, has, select, text, mapText,
    name: value => names.get(value) ?? "",
    any: (value, queries, exact) => entries(queries).some(query => has(value, query, exact)),
    all: (value, queries, exact) => entries(queries).every(query => has(value, query, exact)),
    add: (value, tag) => container({ Tags: [...container(value).Tags, tag] }),
    remove: (value, tag) => ({ Tags: container(value).Tags.filter(value => value !== tag) }),
    equals: (a, b) => { const left = container(a).Tags; const right = new Set(container(b).Tags); return left.length === right.size && left.every(tag => right.has(tag)); },
    union: (a, b) => container({ Tags: [...container(a).Tags, ...container(b).Tags] }),
    intersection: (a, b) => { const right = new Set(container(b).Tags); return { Tags: container(a).Tags.filter(tag => right.has(tag)) }; },
    difference: (a, b) => { const right = new Set(container(b).Tags); return { Tags: container(a).Tags.filter(tag => !right.has(tag)) }; }
  };
})();`;
}
