import { flushTextDrafts } from "@haptic/editor-kit";
import { tabCloseDecision, type TabCloseDecision } from "./dirty-document-prompts";

/**
 * What closing the tabs `ids` does: the open ones close at once, or after the
 * unsaved-changes prompt when any is dirty. Text still being typed (an
 * Inspector field's or a Text Editor tab's draft) is committed first, so a
 * draft for an asset being closed makes it dirty and the prompt covers it.
 * Null when none of them is open.
 */
export function tabCloseRequest(
  ids: readonly string[],
  getOpenDocuments: () => readonly { id: string; dirty: boolean }[],
): { decision: TabCloseDecision; ids: string[] } | null {
  flushTextDrafts();
  const wanted = new Set(ids);
  const open = getOpenDocuments().filter((doc) => wanted.has(doc.id));
  if (open.length === 0) return null;
  return { decision: tabCloseDecision(open.some((doc) => doc.dirty)), ids: open.map((doc) => doc.id) };
}
