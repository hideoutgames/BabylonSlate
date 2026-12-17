import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * Save All, a tab close, Close Project and leaving the page commit text still
 * being typed through `flushTextDrafts`, which reaches only fields registered
 * with `useDraftFlush` or `useTextDraft`. A field that keeps a draft until blur
 * without registering saves the old value while showing All Changes Saved, and
 * its later blur dirties the document again. The shared fields register
 * themselves; this source read makes a new hand-rolled one fail here instead.
 *
 * The source text is the contract because registration is a hook call that no
 * rendered output reveals. The pattern is deliberately narrow: a component that
 * has a blur handler and either a `useState` draft (a binding named `...draft...`)
 * or an uncontrolled field (`defaultValue=`). Build such fields from
 * `CommitTextInput`, `NumberField`, `NumericDragField`, `InlineRenameInput` or
 * `useTextDraft` instead of listing them here.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOTS = ["apps/editor/src", "packages/editor-kit/src", "packages/graph-ui/src", "packages/ui/src"];
const SKIPPED_FOLDERS = new Set(["node_modules", "test-support", "testing", "node-audit"]);

/** Drafts that are not document edits, so Save All has nothing to commit for them. */
const NOT_DOCUMENT_DRAFTS: Record<string, string> = {
  "apps/editor/src/components/android-packaging-settings.tsx":
    "Engine Settings kept by the desktop app and its secret store, applied when typed or left, never by Save All",
  "apps/editor/src/components/ios-signing-settings.tsx":
    "Engine Settings Team ID applied while typing once complete; blur only drops an incomplete one",
  "apps/editor/src/components/project-export-settings.tsx":
    "App ID applied while typing once valid; blur only drops an invalid one",
  "apps/editor/src/components/debug-console.tsx": "the Play console's command line, which is run, not saved",
  "apps/editor/src/panels/simulation-inspector.tsx": "values sent to a running Simulation, which is never saved",
};

function sourceFiles(folder: string): string[] {
  return readdirSync(join(REPO, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : sourceFiles(path);
    return entry.name.endsWith(".tsx") && !entry.name.includes(".test.") ? [path] : [];
  });
}

function holdsUnregisteredDraft(source: string): boolean {
  const draftState = /\[\s*\w*[dD]raft\w*\s*,\s*set\w+\s*\]\s*=\s*useState\b/.test(source);
  const uncontrolled = /\bdefaultValue=\{/.test(source);
  const blur = /\bonBlur(?:Capture)?=/.test(source);
  const registered = /\buse(?:DraftFlush|TextDraft)\(/.test(source);
  return (draftState || uncontrolled) && blur && !registered;
}

describe("fields that keep a draft until blur", () => {
  const files = ROOTS.flatMap(sourceFiles);

  it("register with Save All's flush", () => {
    const unregistered = files
      .filter((path) => holdsUnregisteredDraft(readFileSync(join(REPO, path), "utf8")))
      .filter((path) => !(path in NOT_DOCUMENT_DRAFTS));
    expect(unregistered).toEqual([]);
  });

  it("lists only exceptions that still hold such a draft", () => {
    const stale = Object.keys(NOT_DOCUMENT_DRAFTS)
      .filter((path) => !files.includes(path) || !holdsUnregisteredDraft(readFileSync(join(REPO, path), "utf8")));
    expect(stale).toEqual([]);
  });
});
