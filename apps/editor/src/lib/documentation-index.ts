import {
  chordFromClick,
  chordFromEvent,
  isApplePlatform,
  normalizeChord,
  type DocumentationClick,
  type DocumentationHost,
  type KeybindEvent,
  type KeyChord,
  type OpenDocumentationOptions,
} from "@haptic/editor-kit";
import { docsNodeKey, docsPinKey, type DocsIndex } from "@haptic/build-config/docs-index-format";
import { documentationHref, resolveDocumentationTarget } from "./documentation-targets";

let loading: Promise<DocsIndex> | null = null;

/** The documentation index, loaded once on first use: a chunk of its own, never part of the editor's boot. */
export function loadDocumentationIndex(): Promise<DocsIndex> {
  loading ??= import("virtual:haptic-docs-index").then((module) => module.default);
  return loading;
}

/** Shows a page (a site path with its fragment) in a Documentation tab. */
export type OpenDocumentationPage = (href: string, options?: OpenDocumentationOptions) => void;

/**
 * Whether a click is the Open Documentation gesture: one of its bound click chords (`Alt+Click` by default), or one
 * of them with Shift added, which opens another tab.
 */
export function documentationGesture(
  event: DocumentationClick,
  chords: readonly KeyChord[],
  apple: boolean = isApplePlatform(),
): OpenDocumentationOptions | null {
  return boundChord(chordFromClick(event, apple), chords);
}

/**
 * Whether a key press is **Open Documentation For Selection**: one of its bound chords (F1 by default), or one of
 * them with Shift added, which opens another tab.
 */
export function documentationSelectionKey(
  event: KeybindEvent,
  chords: readonly KeyChord[],
  apple: boolean = isApplePlatform(),
): OpenDocumentationOptions | null {
  return boundChord(chordFromEvent(event, apple), chords);
}

/** `{}` when `chord` is bound, `{ newTab }` when it is a bound chord with Shift added, else null. */
function boundChord(chord: KeyChord | null, chords: readonly KeyChord[]): OpenDocumentationOptions | null {
  if (!chord) return null;
  if (chords.includes(chord)) return {};
  if (!/(^|\+)Shift\+/.test(chord)) return null;
  const withoutShift = normalizeChord(chord.replace(/(^|\+)Shift\+/, "$1"));
  return withoutShift && chords.includes(withoutShift) ? { newTab: true } : null;
}

/**
 * The host over a loaded index (or none yet: no descriptions, nothing to open). `gestureChords` are the bound
 * **Open Documentation** click chords, `selectionChords` the **Open Documentation For Selection** key chords.
 */
export function documentationHost(
  index: DocsIndex | null,
  openPage: OpenDocumentationPage = () => {},
  gestureChords: readonly KeyChord[] = ["Alt+Click"],
  selectionChords: readonly KeyChord[] = ["F1"],
): DocumentationHost {
  return {
    canOpen: (target) => index !== null && resolveDocumentationTarget(index, target) !== null,
    open: (target, options) => {
      const location = index && resolveDocumentationTarget(index, target);
      if (location) openPage(documentationHref(location), options);
    },
    gesture: (event) => documentationGesture(event, gestureChords),
    selectionKey: (event) => documentationSelectionKey(event, selectionChords),
    nodeSummary: (graph, nodeId) => index?.nodes[docsNodeKey(graph, nodeId)]?.summary || undefined,
    pinDescription: (graph, nodeId, direction, label) =>
      index?.nodes[docsNodeKey(graph, nodeId)]?.pins[docsPinKey(direction, label)],
  };
}
