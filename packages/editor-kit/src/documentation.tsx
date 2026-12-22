import { createContext, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { BookOpenTextIcon } from "lucide-react";
import type { KeybindEvent } from "./keybinds";
import type { NestedMenuItem } from "./nested-menu";

/**
 * Open Documentation: what an element documents, the host that resolves it to a page of the bundled documentation,
 * and the click gesture (Alt+Click by default) that opens it. The editor provides the host (`DocumentationContext`);
 * without one, nothing offers documentation and every click acts as it always does.
 */

/** Node reference families: `script` covers Class, Scene and Animation Graph nodes. */
export type DocumentationNodeGraph = "script" | "material" | "particle" | "behaviour-tree";

/**
 * Inspector rows a guide page documents rather than a component, asset type or node page: an actor's own rows, a Scene
 * Layer element's layout groups, a Class member's settings, a Scene's or Scene Layer's settings, a Class's own settings,
 * the Timeline Inspector and the Play and Simulation Inspectors.
 */
export type DocumentationGuide =
  | "actor"
  | "sceneLayerActor"
  | "sceneLayerSlot"
  | "sceneLayerCanvas"
  | "sceneLayerSize"
  | "sceneLayerOrder"
  | "sceneLayerContainer"
  | "sceneLayerRenderTransform"
  | "sceneLayerSwitcher"
  | "sceneSettings"
  | "sceneLayerSettings"
  | "classSettings"
  | "timeline"
  | "playInspector"
  | "simulationInspector"
  | "variable"
  | "componentVariable"
  | "function"
  | "eventDispatcher"
  | "scriptInterface";

/** A section of a node's reference page: its **Settings** (the node's own Inspector rows) or its **Inputs** (pin defaults). */
export type DocumentationNodeSection = "settings" | "inputs";

/**
 * Something with its own page: a node, an engine component, an asset type, a Project or Engine Settings page, or a
 * guide section that documents a group of rows. A node with a `section` opens at that section of its page.
 */
export type DocumentationOwner =
  | { kind: "node"; graph: DocumentationNodeGraph; nodeId: string; section?: DocumentationNodeSection }
  | { kind: "component"; classId: string }
  | { kind: "assetType"; type: string }
  | { kind: "settings"; scope: "project" | "engine"; page: string }
  | { kind: "guide"; guide: DocumentationGuide };

export type DocumentationTarget =
  | DocumentationOwner
  /** An editor window; an asset editor's window that has no page of its own opens its asset type's page. */
  | { kind: "panel"; id: string; assetType?: string }
  | { kind: "settingsSection"; scope: "project" | "engine"; page: string; section: string }
  /**
   * A row of its owner: a component's, asset type's or settings page's page at the heading or settings row named
   * `label`, else the page; a node's at its **Settings** (or the owner's `section`); a guide's at its section.
   */
  | { kind: "property"; owner: DocumentationOwner; label: string };

export interface OpenDocumentationOptions {
  /** Open another Documentation tab instead of navigating the open one. */
  newTab?: boolean;
}

/** The modifier keys and button of a click. */
export type DocumentationClick = Pick<MouseEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "button">;

export interface DocumentationHost {
  /** Whether `target` has a page. */
  canOpen(target: DocumentationTarget): boolean;
  open(target: DocumentationTarget, options?: OpenDocumentationOptions): void;
  /**
   * Whether a click is the Open Documentation gesture, and with which options: the bound modifiers (Alt by default),
   * plus Shift for a new tab. Null for any other click.
   */
  gesture(event: DocumentationClick): OpenDocumentationOptions | null;
  /**
   * Whether a key press is **Open Documentation for Selection** (F1 by default), and with which options: plus Shift
   * for a new tab. Null for any other key. Graphs open their first selected node's page; Add Node its highlighted row's.
   */
  selectionKey(event: KeybindEvent): OpenDocumentationOptions | null;
  /** A node's description: the first paragraph of its page. */
  nodeSummary(graph: DocumentationNodeGraph, nodeId: string): string | undefined;
  /** A pin's description: the Description cell of its row (`label` as the page names the pin). */
  pinDescription(graph: DocumentationNodeGraph, nodeId: string, direction: "in" | "out", label: string): string | undefined;
}

export const DocumentationContext = createContext<DocumentationHost | null>(null);

/** The editor's documentation host, or null outside the editor. */
export function useDocumentation(): DocumentationHost | null {
  return useContext(DocumentationContext);
}

export const OPEN_DOCUMENTATION_LABEL = "Open Documentation";

/** Dispatched on `window` as the editor opens a documentation page: open overlays close so the page shows. */
export const DOCUMENTATION_OPENED_EVENT = "haptic:documentation-opened";

export function announceDocumentationOpened(): void {
  // No window outside a browser (a test of the tab logic alone): nothing is open to close.
  globalThis.window?.dispatchEvent(new Event(DOCUMENTATION_OPENED_EVENT));
}

/**
 * Closes an open overlay (a dialog, popup or picker) when a documentation page opens, from inside it or anywhere
 * else. The result is true from then until the overlay opens again: a dialog then leaves focus with the
 * Documentation tab instead of returning it to what opened the dialog (`finalFocus`). Pass `finalFocus` the boolean,
 * never a function: for a function Base UI returns the focus even when it has moved elsewhere while the dialog closed.
 */
export function useCloseOnDocumentationOpened(open: boolean, close: () => void): boolean {
  const [closedForDocumentation, setClosedForDocumentation] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setClosedForDocumentation(false);
  }
  const latestClose = useRef(close);
  useEffect(() => {
    latestClose.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const onOpened = () => {
      setClosedForDocumentation(true);
      latestClose.current();
    };
    window.addEventListener(DOCUMENTATION_OPENED_EVENT, onOpened);
    return () => window.removeEventListener(DOCUMENTATION_OPENED_EVENT, onOpened);
  }, [open]);
  return closedForDocumentation;
}

/**
 * What the PropertyGrid rows below document: each row offers its owner's page (an engine component's, an asset
 * type's, a settings page's), at the heading or settings row its label names. Without one, rows offer nothing.
 */
export const DocumentationOwnerContext = createContext<DocumentationOwner | null>(null);

/** The documentation item for a menu that already has items: a separator, then the item; nothing without a page. */
export function documentationMenuItems(
  host: DocumentationHost | null,
  target: DocumentationTarget | null | undefined,
): NestedMenuItem[] {
  const item = documentationMenuItem(host, target);
  return item ? [{ type: "separator", id: "open-documentation-separator" }, item] : [];
}

/** A plain (non-submenu) context menu item. */
export type DocumentationMenuItem = Extract<NestedMenuItem, { onSelect: () => void }>;

/**
 * The **Open Documentation** context menu item for `target`, or null when it has no page (the item is left out).
 * Hosts place it near the bottom of their menu, above destructive items.
 */
export function documentationMenuItem(
  host: DocumentationHost | null,
  target: DocumentationTarget | null | undefined,
): DocumentationMenuItem | null {
  if (!host || !target || !host.canOpen(target)) return null;
  return {
    id: "open-documentation",
    label: OPEN_DOCUMENTATION_LABEL,
    icon: <BookOpenTextIcon />,
    testId: "open-documentation",
    onSelect: () => host.open(target),
  };
}

/** How far a press may move and still be a click. */
const CLICK_SLOP_PX = 8;

/**
 * Makes the Open Documentation gesture (Alt+Click by default) on an element inside `ref` open the page of the target
 * `targetFor` finds for it. A gesture press on an element with a page is taken whole, in the capture phase: the
 * element neither selects, drags nor activates, and the page opens on the click that ends it when the pointer has
 * not moved. A press with no page behind it, or without the gesture, reaches the element as usual.
 */
export function useDocumentationGesture(
  ref: RefObject<HTMLElement | null>,
  targetFor: (element: Element) => DocumentationTarget | null | undefined,
  enabled = true,
): void {
  const host = useDocumentation();
  const latest = useRef({ host, targetFor });
  useEffect(() => {
    latest.current = { host, targetFor };
  });
  useEffect(() => {
    if (!host || !enabled) return;
    // Listens on the document, ahead of every element: `ref` may mount after this effect runs (a dialog's popup).
    const within = (event: Event): event is Event & { target: Element } =>
      event.target instanceof Element && Boolean(ref.current?.contains(event.target));
    let pending: { target: DocumentationTarget; options: OpenDocumentationOptions; x: number; y: number } | null = null;
    // The double-click a second gesture click makes belongs to the gesture too.
    let claimedClickAt = Number.NEGATIVE_INFINITY;
    const claim = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const onPointerDown = (event: PointerEvent) => {
      pending = null;
      const { host: current, targetFor: find } = latest.current;
      if (!current || event.pointerType === "touch" || !within(event)) return;
      const options = current.gesture(event);
      if (!options) return;
      const target = find(event.target);
      if (!target || !current.canOpen(target)) return;
      pending = { target, options, x: event.clientX, y: event.clientY };
      claim(event);
    };
    const onPress = (event: Event) => {
      if (!within(event)) return;
      if (pending || (event.type === "dblclick" && event.timeStamp - claimedClickAt < 1000)) claim(event);
    };
    const onClick = (event: MouseEvent) => {
      if (!pending) return;
      const { target, options, x, y } = pending;
      pending = null;
      claimedClickAt = event.timeStamp;
      claim(event);
      if (Math.hypot(event.clientX - x, event.clientY - y) > CLICK_SLOP_PX) return;
      latest.current.host?.open(target, options);
    };
    const events: [string, EventListener][] = [
      ["pointerdown", onPointerDown as EventListener],
      ["mousedown", onPress],
      ["pointerup", onPress],
      ["mouseup", onPress],
      ["dblclick", onPress],
      ["click", onClick as EventListener],
    ];
    for (const [type, listener] of events) document.addEventListener(type, listener, true);
    return () => {
      for (const [type, listener] of events) document.removeEventListener(type, listener, true);
    };
  }, [enabled, host, ref]);
}
