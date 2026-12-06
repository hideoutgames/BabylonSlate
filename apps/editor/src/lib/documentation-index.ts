import {
  chordFromClick,
  isApplePlatform,
  normalizeChord,
  type DocumentationClick,
  type DocumentationHost,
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
  const chord = chordFromClick(event, apple);
  if (!chord) return null;
  if (chords.includes(chord)) return {};
  if (!event.shiftKey) return null;
  const withoutShift = normalizeChord(chord.replace(/(^|\+)Shift\+/, "$1"));
  return withoutShift && chords.includes(withoutShift) ? { newTab: true } : null;
}

/**
 * The host over a loaded index (or none yet: no descriptions, nothing to open). `gestureChords` are the bound
 * **Open Documentation** click chords.
 */
export function documentationHost(
  index: DocsIndex | null,
  openPage: OpenDocumentationPage = () => {},
  gestureChords: readonly KeyChord[] = ["Alt+Click"],
): DocumentationHost {
  return {
    canOpen: (target) => index !== null && resolveDocumentationTarget(index, target) !== null,
    open: (target, options) => {
      const location = index && resolveDocumentationTarget(index, target);
      if (location) openPage(documentationHref(location), options);
    },
    gesture: (event) => documentationGesture(event, gestureChords),
    nodeSummary: (graph, nodeId) => index?.nodes[docsNodeKey(graph, nodeId)]?.summary || undefined,
    pinDescription: (graph, nodeId, direction, label) =>
      index?.nodes[docsNodeKey(graph, nodeId)]?.pins[docsPinKey(direction, label)],
  };
}
