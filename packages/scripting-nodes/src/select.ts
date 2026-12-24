import {
  pin,
  type NodeDefinition,
  type PinType,
  BOOL,
  COLOR,
  FLOAT,
  INT,
  QUAT,
  RESOLVING_WILDCARD,
  ROTATOR,
  STRING,
  TAG,
  TAG_CONTAINER,
  TRANSFORM,
  VEC2,
  VEC3,
  VEC4,
  assetRef,
  classRef,
  enumRef,
  enumMemberId,
  objectRef,
} from "@haptic/scripting";
import { enumGuidOf, enumMemberPinName, enumMembersOf } from "./enum";

const SELECT_OPTION_PIN_PREFIX = "option:";
const SELECT_SEARCH_ALIASES = ["?:", "condition ? a : b", "ternary"] as const;

/** A Select option pin's id: the member's id (`enumMemberId`), so a rename keeps its wire and value. */
export function selectOptionPinId(memberId: string): string {
  return `${SELECT_OPTION_PIN_PREFIX}${encodeURIComponent(memberId)}`;
}

/**
 * Takes the True value or the False one by its `index` pin, named **Condition** as Branch's Bool is.
 * `optional`: an unwired value is None (object references, which take no typed value) instead of a required input.
 * `emptyIsValue`: an empty pick is a value to select, so it reports nothing.
 */
function typedSelect(
  id: string,
  title: string,
  type: PinType,
  optional = false,
  emptyIsValue = false,
): NodeDefinition {
  return {
    id,
    title,
    category: "select",
    searchAliases: SELECT_SEARCH_ALIASES,
    pure: true,
    pins: () => [
      pin("index", "Condition", "in", BOOL),
      { ...pin("false", "False", "in", type, "data", optional), ...(emptyIsValue ? { emptyIsValue } : {}) },
      { ...pin("true", "True", "in", type, "data", optional), ...(emptyIsValue ? { emptyIsValue } : {}) },
      pin("out", "Out", "out", type),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("index")}) ? (${ctx.input("true")}) : (${ctx.input("false")}))`,
    }),
  };
}

function enumSelectCodegen(ctx: {
  input: (pinName: string) => string;
  node: { properties: Record<string, unknown> };
}): Record<string, string> {
  const members = enumMembersOf(ctx.node.properties);
  if (members.length === 0) {
    return { out: "null" };
  }
  // The Index is read once; only the chosen option is evaluated. An Index
  // matching no member selects the first member's option, its default value.
  let expr = ctx.input(selectOptionPinId(enumMemberId(members[0]!)));
  for (let i = members.length - 1; i >= 1; i -= 1) {
    const member = members[i]!;
    const option = ctx.input(selectOptionPinId(enumMemberId(member)));
    expr = `(i === ${JSON.stringify(member.name)} ? (${option}) : ${expr})`;
  }
  if (members.length === 1) return { out: expr };
  return { out: `((i) => ${expr})(${ctx.input("index")})` };
}

export const selectNodes: NodeDefinition[] = [
  {
    id: "select.bool",
    title: "Select Bool",
    category: "select",
    searchAliases: SELECT_SEARCH_ALIASES,
    pure: true,
    pins: () => [
      pin("index", "Condition", "in", BOOL),
      pin("false", "False", "in", BOOL),
      pin("true", "True", "in", BOOL),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("index")}) ? (${ctx.input("true")}) : (${ctx.input("false")}))`,
    }),
  },
  typedSelect("select.int", "Select Int", INT),
  typedSelect("select.float", "Select Float", FLOAT),
  typedSelect("select.string", "Select String", STRING),
  typedSelect("select.vec2", "Select Vector2", VEC2),
  typedSelect("select.vec3", "Select Vector3", VEC3),
  typedSelect("select.vec4", "Select Vector4", VEC4),
  typedSelect("select.rotator", "Select Rotator", ROTATOR),
  typedSelect("select.transform", "Select Transform", TRANSFORM),
  typedSelect("select.color", "Select Color", COLOR),
  typedSelect("select.tag", "Select Tag", TAG),
  typedSelect("select.tagContainer", "Select TagContainer", TAG_CONTAINER),
  typedSelect("select.quat", "Select Quaternion", QUAT),
  typedSelect("select.object", "Select Object", objectRef("Object"), true),
  typedSelect("select.class", "Select Class", classRef("Object")),
  // None is an asset to select: an empty pick reports nothing.
  typedSelect("select.asset", "Select Asset", assetRef(""), false, true),
  {
    id: "enum.select",
    title: "Select",
    category: "enum",
    pure: true,
    pins: (properties) => {
      const type = enumRef(enumGuidOf(properties));
      return [
        pin("index", "Index", "in", type),
        ...enumMembersOf(properties).map((member) =>
          pin(
            selectOptionPinId(enumMemberId(member)),
            enumMemberPinName(enumGuidOf(properties), member.name),
            "in",
            RESOLVING_WILDCARD,
            "data",
            true,
          ),
        ),
        pin("out", "Out", "out", RESOLVING_WILDCARD),
      ];
    },
    codegen: (ctx) => enumSelectCodegen(ctx),
  },
];
