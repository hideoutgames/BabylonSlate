import { useMemo } from "react";
import { useCompileState, useOpenDocumentValue } from "../context/document-context";
import { useValidation } from "../context/validation-context";
import { isGraphDocumentKind, isScriptGraphDocumentKind } from "../services/open-graph-checks";
import type { OpenDocument } from "../services/document-service";
import { asRecord } from "./as-record";
import { equalIgnoringNodePositions } from "./position-free-graph";

/** The part of a document its Compile checks: a Scene's or Scene Layer's script, or the whole document. */
function compiledContent(kind: string, content: unknown): unknown {
  return kind === "scene" || kind === "scene-layer" ? asRecord(content).script : content;
}

/** The arrays whose entries have a place on a canvas: a graph's nodes, and a State Machine's states and aliases. */
const POSITIONED: ReadonlySet<string> = new Set(["nodes", "states", "aliases"]);

/**
 * Whether Compile has something to do in an open document: no compile has checked its graph since it was opened, it was
 * edited since (moving nodes does not count), its editor found a problem no compile has shown, or, for a script, what
 * the open scripts compile to is out of date. False for a document without a graph.
 */
export function useGraphNeedsCompile(documentId: string | null): boolean {
  const { graphsNeedCompile } = useCompileState();
  const { compileCheckOf } = useValidation();
  const check = documentId ? compileCheckOf(documentId) : null;
  const checked = check?.content;
  const unseen = check?.unseen ?? true;
  const select = useMemo(() => {
    let last: { content: unknown; edited: boolean } | null = null;
    return (doc: OpenDocument | undefined): boolean => {
      if (!doc?.content || !isGraphDocumentKind(doc.ref.kind)) return false;
      if (unseen || (graphsNeedCompile && isScriptGraphDocumentKind(doc.ref.kind))) return true;
      if (last?.content !== doc.content) {
        const before = compiledContent(doc.ref.kind, checked), now = compiledContent(doc.ref.kind, doc.content);
        last = { content: doc.content, edited: !equalIgnoringNodePositions(before, now, false, POSITIONED) };
      }
      return last.edited;
    };
  }, [checked, graphsNeedCompile, unseen]);
  return useOpenDocumentValue(documentId, select);
}
