/**
 * Names of the node API (`Engine.<Namespace>.<function>`): one namespace per node category, and one
 * function per node, named after its title. Both rules are fixed here so a name never depends on
 * where a node is registered.
 */

/**
 * The namespace each node category's functions are under, by category id: the category's display
 * name (as Add Node shows it) in PascalCase. A category that is not
 * here has no functions (`NODE_API_EXCLUDED_CATEGORIES` gives each one's reason), and a category
 * in neither table fails the manifest test, so a new category is a decision.
 */
export const NODE_API_NAMESPACES: Readonly<Record<string, string>> = {
  actor: "Actor",
  animation: "Animation",
  array: "Array",
  assetRegistry: "AssetRegistry",
  assets: "Assets",
  audio: "Audio",
  camera: "Camera",
  casting: "Casting",
  color: "Color",
  colorPalettes: "ColorPalettes",
  component: "Component",
  curve: "Curve",
  data: "Data",
  debug: "Debug",
  enum: "Enum",
  "game-instance": "GameInstance",
  globalParameters: "GlobalParameters",
  input: "Input",
  light: "Light",
  literal: "Literal",
  map: "Map",
  material: "Material",
  math: "Math",
  navigation: "Navigation",
  object: "Object",
  particles: "Particles",
  physics: "Physics",
  project: "Project",
  quaternion: "Quaternion",
  random: "Random",
  range: "Range",
  render: "Render",
  rotator: "Rotator",
  "save-game": "SaveGame",
  scalability: "Scalability",
  "behaviour-tree": "BehaviourTree",
  "rich-text": "RichText",
  scene: "Scene",
  "scene-layer": "SceneLayer",
  string: "String",
  system: "System",
  tags: "Tags",
  time: "Time",
  timeline: "Timeline",
  timers: "Timers",
  transform: "Transform",
  tween: "Tween",
  vector: "Vector",
};

/** Categories with no functions, and why: the language or a Code class already covers them. */
export const NODE_API_EXCLUDED_CATEGORIES: Readonly<Record<string, string>> = {
  flow: "Flow control and events: use if, switch, loops, await and the class's methods.",
  variables: "Variables: use fields and local variables.",
  functions: "Function calls: call methods directly.",
  interface: "Interface calls: use Engine.Interfaces (hand-written), or call the function on the object by its camelCase name.",
  subsystem: "Get Subsystem: use Engine.Subsystems.get (hand-written) with the subsystem's class.",
  eventDispatchers: "Event Dispatchers: declare one as a field (name = new EventDispatcher<[…]>()) and use its call, bind, unbind and unbindAll on any object; pass a method or an arrow function as the event.",
  select: "Select: use the conditional operator (a ? b : c).",
  struct: "Make, Break and Set Structure Members: use object literals, property access and spread.",
  editor: "Editor only: games never run these nodes.",
  globalEvents: "Global Events: use Engine.GlobalEvents (hand-written).",
};

/** Words split from a title or pin name: letters and digits, everything else separates them. */
function words(text: string): string[] {
  return text.split(/[^A-Za-z0-9]+/).filter(Boolean);
}

/** `Set Actor Location` → `setActorLocation`, `Sin (Radians)` → `sinRadians`, `New GUID` → `newGuid`. */
export function camelCaseName(text: string): string {
  return words(text)
    .map((word, index) => {
      // An acronym or a word in capitals reads as one word: `GUID` → `Guid`, `UI` → `Ui`.
      const normal = /^[A-Z0-9]+$/.test(word) && word.length > 1 ? word[0] + word.slice(1).toLowerCase() : word;
      return index === 0 ? normal[0]!.toLowerCase() + normal.slice(1) : normal[0]!.toUpperCase() + normal.slice(1);
    })
    .join("");
}

/** Words a parameter cannot be named; such a parameter gets `Value` appended. */
const RESERVED = new Set([
  "arguments", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete",
  "do", "else", "enum", "eval", "export", "extends", "false", "finally", "for", "function", "if", "implements",
  "import", "in", "instanceof", "interface", "let", "new", "null", "package", "private", "protected", "public",
  "return", "static", "super", "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while", "with",
  "yield",
]);

/** A pin's name as a parameter or result field: camelCase, never a reserved word or empty. */
export function pinFieldName(name: string): string {
  const camel = camelCaseName(name) || "value";
  // A node's single unnamed input (`in`) is its value.
  if (camel === "in") return "value";
  const safe = /^[0-9]/.test(camel) ? `_${camel}` : camel;
  // A reserved word names the pin's value: `class` → `classValue`.
  return RESERVED.has(safe) ? `${safe}Value` : safe;
}
