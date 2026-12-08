/**
 * The 2D UI taxonomy every "add" surface of a Scene Layer host shares: Place Actors, the Assets window and Add
 * Component list the built-in 2D elements in these groups, in this order, with these one-line descriptions and
 * hidden search keywords. Common is a curated shortcut group: its members also belong to a home group (2D Button
 * to Input), or have none but Common. A page listing every group shows each element once, in its first group.
 */
import { MAX_RECENTLY_USED_ENTRIES } from "@haptic/vfs";

export type UIGroupId = "common" | "layout" | "input" | "formControls" | "clipAndRepeat" | "helpers";

export interface UIGroup {
  id: UIGroupId;
  label: string;
}

/** The groups, in display order. */
export const UI_GROUPS: readonly UIGroup[] = [
  { id: "common", label: "Common" },
  { id: "layout", label: "Layout" },
  { id: "input", label: "Input" },
  { id: "formControls", label: "Form Controls" },
  { id: "clipAndRepeat", label: "Clip And Repeat" },
  { id: "helpers", label: "Helpers" },
];

/** The actor class the 2D Scene Layer Actor Switcher places; it is not a component. */
export const SCENE_LAYER_SWITCHER_KEY = "SceneLayerActorSwitcher";

export interface UIElement {
  /** The engine component class id; for the switcher, its actor class id. */
  key: string;
  title: string;
  /** One line, shown as the row tooltip. */
  description: string;
  /** Hidden search terms, such as the Unreal widget names. */
  keywords: readonly string[];
  /** The group it lives in; Common lists some of these again. */
  group: UIGroupId;
  /** Placed as an actor only: never offered by Add Component. */
  placeOnly?: true;
}

const element = (
  key: string,
  title: string,
  group: UIGroupId,
  description: string,
  keywords: readonly string[],
  placeOnly?: true,
): UIElement => ({ key, title, group, description, keywords, ...(placeOnly ? { placeOnly } : {}) });

/** Every 2D element in display order: by group, then by its place in the group. */
export const UI_ELEMENTS: readonly UIElement[] = [
  element("2DPanelComponent", "2D Panel", "common", "A stretchable background that keeps its corners and edges intact at any size", ["border", "background", "nine slice", "9-slice", "frame"]),
  element("2DTextComponent", "2D Text", "common", "Draws text from a Font", ["label", "text block", "string"]),
  element("2DRichTextComponent", "2D Rich Text", "common", "Draws text with inline formatting, images and animated letters", ["rich text block", "markup", "typewriter"]),
  element("2DTextureComponent", "2D Texture", "common", "Draws a Texture as a flat image", ["image", "picture", "icon"]),
  element("2DMaterialComponent", "2D Material", "common", "Draws a Material as a flat square for gradients, glows and animated shaders", ["image", "shader", "effect"]),
  element("2DVerticalBoxComponent", "2D Vertical Box", "layout", "Stacks its children from top to bottom", ["vbox", "column", "stack"]),
  element("2DHorizontalBoxComponent", "2D Horizontal Box", "layout", "Lines up its children from left to right", ["hbox", "row"]),
  element("2DOverlayBoxComponent", "2D Overlay Box", "layout", "Layers its children in the same area, aligning each one", ["overlay", "layers", "stack"]),
  element("2DNamedSlotComponent", "2D Named Slot", "layout", "Marks a place in a Scene Layer Actor Class where each placed instance puts its own content", ["named slot", "slot", "content", "placeholder"]),
  element("2DSizeBoxComponent", "2D Size Box", "layout", "Gives its content a set size, or limits the size it asks for", ["width", "height", "min", "max"]),
  element("2DScaleBoxComponent", "2D Scale Box", "layout", "Scales its content to fit or fill its area", ["fit", "fill", "aspect"]),
  element("2DWrapBoxComponent", "2D Wrap Box", "layout", "Lines up its children and starts a new line when one does not fit", ["wrap", "flow"]),
  element("2DUniformGridComponent", "2D Uniform Grid", "layout", "Places its children in rows and columns of equal cells", ["grid", "table", "cells"]),
  element("2DGridPanelComponent", "2D Grid Panel", "layout", "Places its children in sized rows and columns, letting a child span several", ["grid", "table", "span"]),
  element("2DScrollBoxComponent", "2D Scroll Box", "layout", "Clips its content to a window the player can scroll", ["scroll", "list"]),
  element("2DSpacerComponent", "2D Spacer", "layout", "Adds empty space between the elements of a box", ["gap", "padding"]),
  element("2DSafeAreaComponent", "2D Safe Area", "layout", "Keeps its content clear of device cut-outs and rounded corners", ["notch", "safe zone", "insets"]),
  element("2DButtonComponent", "2D Button", "input", "Reacts to taps, clicks, hover and keyboard or gamepad focus", ["click", "tap", "press"]),
  element("2DFocusTargetComponent", "2D Focus Target", "input", "Lets keyboard and gamepad navigation reach any element", ["focus", "navigation", "gamepad"]),
  element("2DJoystickComponent", "2D Joystick", "input", "An on-screen touch joystick that feeds two axes into Input Axis assets", ["thumbstick", "virtual stick", "touch"]),
  element("2DSliderComponent", "2D Slider", "formControls", "A draggable handle that picks a number between Min and Max", ["range", "value"]),
  element("2DRangeSliderComponent", "2D Range Slider", "formControls", "A slider with two handles that picks a lower and an upper value", ["range", "min max"]),
  element("2DCheckboxComponent", "2D Checkbox", "formControls", "A box the player taps to switch a checked state on or off", ["check box", "tick"]),
  element("2DRadioButtonComponent", "2D Radio Button", "formControls", "A round button in a group where only one can be checked", ["option", "radio group"]),
  element("2DToggleComponent", "2D Toggle", "formControls", "A switch with a sliding knob that turns a setting on or off", ["switch", "on off"]),
  element("2DTextInputComponent", "2D Text Input", "formControls", "A single-line field the player types into", ["editable text", "text box", "field"]),
  element("2DNumericInputComponent", "2D Numeric Input", "formControls", "An editable number with plus and minus buttons", ["spin box", "number", "stepper"]),
  element("2DDropdownComponent", "2D Dropdown", "formControls", "A button that opens a list of options to pick one from", ["combo box", "select", "menu", "list"]),
  element("2DProgressBarComponent", "2D Progress Bar", "formControls", "A bar that fills to show a value such as health or loading progress", ["progress", "health", "loading", "meter"]),
  element("2DMaskPanelComponent", "2D Mask Panel", "clipAndRepeat", "A box that clips everything inside it to its own rectangle", ["clip", "retainer"]),
  element("2DMaskComponent", "2D Mask", "clipAndRepeat", "Clips an actor and everything under it to a rectangle, without changing layout", ["clip"]),
  element("2DVirtualizedListComponent", "2D Virtualized List", "clipAndRepeat", "A scrolling list of identical items that creates only those in view", ["list view", "list", "recycler"]),
  element("2DVirtualizedGridComponent", "2D Virtualized Grid", "clipAndRepeat", "A scrolling grid of identical items that creates only those in view", ["tile view", "grid"]),
  element("2DAnchorComponent", "2D Anchor", "helpers", "Pins an actor to a point on the layer and offsets it from there", ["pin", "align"]),
  element("2DPainterComponent", "2D Painter", "helpers", "A transparent surface for lines, shapes and paths drawn from a script", ["draw", "canvas", "vector", "paint"]),
  element("2DBackgroundBlurComponent", "2D Background Blur", "helpers", "Blurs whatever is drawn behind its rectangle, for frosted panels", ["frosted glass", "backdrop", "blur"]),
  element("2DPostProcessingPanelComponent", "Post Processing Panel", "helpers", "Runs a post-process Material over the part of the layer inside its rectangle", ["blur", "post process", "effect"]),
  element(SCENE_LAYER_SWITCHER_KEY, "2D Scene Layer Actor Switcher", "helpers", "Shows one Scene Layer Actor Class at a time from its list", ["widget switcher", "tabs", "pages"], true),
];

/** Common's members, in display order: the everyday elements, listed again from their home groups. */
const COMMON_KEYS: readonly string[] = [
  "2DPanelComponent",
  "2DTextComponent",
  "2DRichTextComponent",
  "2DButtonComponent",
  "2DTextureComponent",
  "2DMaterialComponent",
];

const BY_KEY: ReadonlyMap<string, UIElement> = new Map(UI_ELEMENTS.map((entry) => [entry.key, entry]));

export function uiElement(key: string): UIElement | undefined {
  return BY_KEY.get(key);
}

export function uiGroupLabel(id: UIGroupId): string {
  return UI_GROUPS.find((group) => group.id === id)!.label;
}

/** Which elements a surface offers: Add Component leaves out the place-only switcher. */
export type UIPaletteSurface = "place" | "component";

const offered = (entry: UIElement, surface: UIPaletteSurface) => surface === "place" || !entry.placeOnly;

/** One group's elements in display order; Common lists its curated members. */
export function uiGroupElements(id: UIGroupId, surface: UIPaletteSurface): UIElement[] {
  const members = id === "common"
    ? COMMON_KEYS.map((key) => BY_KEY.get(key)!)
    : UI_ELEMENTS.filter((entry) => entry.group === id);
  return members.filter((entry) => offered(entry, surface));
}

/**
 * Every group with its elements, each element once, in the first group that lists it (2D Button in Common, not
 * again in Input); empty groups are left out.
 */
export function uiPaletteSections(surface: UIPaletteSurface): Array<{ group: UIGroup; elements: UIElement[] }> {
  const seen = new Set<string>();
  return UI_GROUPS.flatMap((group) => {
    const elements = uiGroupElements(group.id, surface).filter((entry) => !seen.has(entry.key));
    for (const entry of elements) seen.add(entry.key);
    return elements.length > 0 ? [{ group, elements }] : [];
  });
}

/** The group an element shows under when each element is listed once: its first section. */
export function uiSectionLabel(key: string): string | undefined {
  if (COMMON_KEYS.includes(key)) return uiGroupLabel("common");
  const entry = BY_KEY.get(key);
  return entry ? uiGroupLabel(entry.group) : undefined;
}

/**
 * How well `query` (lower case, trimmed) matches an entry: 0 when its title starts with it (ignoring a leading
 * `2D `), 1 when a word of the title does, 2 for any other title match, 3 for a match in its group, description,
 * keywords or `extra` text, and null for none.
 */
export function uiSearchRank(
  query: string,
  entry: { title: string; description?: string; keywords?: readonly string[] },
  extra: readonly string[] = [],
): number | null {
  if (!query) return 0;
  const title = entry.title.toLowerCase();
  const bare = title.replace(/^2d /, "");
  if (title.startsWith(query) || bare.startsWith(query)) return 0;
  if (title.split(/\s+/).some((word) => word.startsWith(query))) return 1;
  if (title.includes(query)) return 2;
  const rest = [entry.description ?? "", ...(entry.keywords ?? []), ...extra].join(" ").toLowerCase();
  return rest.includes(query) ? 3 : null;
}

export const RECENTLY_USED_LABEL = "Recently Used";

/**
 * A Recently Used list after `id` is added: newest first, without repeats, entries `resolves` rejects dropped,
 * at most `MAX_RECENTLY_USED_ENTRIES` long.
 */
export function recordRecentlyUsed(
  list: readonly string[],
  id: string,
  resolves: (id: string) => boolean = () => true,
): string[] {
  return [id, ...list.filter((entry) => entry !== id && resolves(entry))].slice(0, MAX_RECENTLY_USED_ENTRIES);
}
