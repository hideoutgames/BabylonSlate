import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleXIcon, ExternalLinkIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import {
  CODE_ASSET_TYPE,
  codeSourceFileName,
  normalizeCodeAsset,
  type CodeAssetPayload,
} from "@haptic/core";
import { draftArea, useTextDraft } from "@haptic/editor-kit";
import { IconActionButton } from "./icon-action-button";
import { EditButton } from "./edit-button";
import { cn } from "@haptic/ui/lib/utils";
import type { Diagnostic } from "@haptic/scripting";
import { usePublishDocumentDiagnostics } from "../lib/document-diagnostics";
import { useOptionalProjectSearch } from "../context/project-search-context";
import { useOptionalValidation } from "../context/validation-context";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { asRecord } from "../lib/as-record";
import { useAuthoringLock } from "../lib/use-authoring-lock";
import { classIdFromClassAsset, classParentLookup, codeClassNameFromAsset } from "../lib/class-asset-lookup";
import { scheduleCodeNodeApiBuild } from "../lib/code-api";
import { codeCompletionSource } from "../lib/code-completions";
import { codeExternalEditorHost, openCodeSourceExternally } from "../lib/code-external-editor";
import { codeParentMembers, headerCodeMethods, headerDispatcherNames } from "../lib/code-parent-members";
import { codeTemplateSource } from "../lib/code-template";
import type { CodeSourceAnalysis } from "../lib/code-source";
import { loadCodeTools, type CodeTools } from "../lib/code-tools";
import { useGlobalEventCatalog } from "../lib/use-global-event-catalog";
import { CODE_OVERRIDE_KEYWORD, codeOverrideFix } from "../lib/code-validation";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { codeParentCatalog, codeParentName, resolveCodeParent } from "../lib/code-header";
import { defaultNodeRegistry } from "../services/graph-validation";
import { KeyboardAwareEditorArea } from "./keyboard-aware-editor-area";
import { LazyCodeBodyEditor } from "./lazy-code-editors";
import type { CodeEditorMark } from "./js-body-editor";

/** Edits wait this long after the last keystroke before they commit as one Undo step. */
const IDLE_COMMIT_MS = 800;

/** Sucrase and acorn, loaded with the first Code tab. */
function useCodeTools(): CodeTools | null {
  const [tools, setTools] = useState<CodeTools | null>(null);
  useEffect(() => {
    let live = true;
    loadCodeTools().then((loaded) => { if (live) setTools(loaded); }, () => undefined);
    return () => { live = false; };
  }, []);
  return tools;
}

/** The open Code document: its payload, its header parent and class id, and commits that record Undo steps. */
function useCodeDocument() {
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const doc = useOpenDocument(documentId);
  // One object per content: the diagnostics compile again when it changes.
  const content = doc?.content;
  const code = useMemo(() => normalizeCodeAsset(asRecord(content)), [content]);
  const path = doc?.ref.path ?? "";
  // The registry lists its current catalog; the epoch says when that changed.
  const assets = useMemo(() => {
    void registryEpoch;
    return assetRegistry?.list() ?? [];
  }, [assetRegistry, registryEpoch]);
  const asset = assets.find((entry) => entry.path === path);
  // As last saved; the panel follows the source's `extends` as it is typed.
  const parentClass = asset?.header.parentClass ?? "Object";
  const commit = useCallback((next: CodeAssetPayload, field?: string) => {
    void applyAssetDocumentChange(documentId, normalizeCodeAsset(next) as unknown as Record<string, unknown>, field ? `code:${field}` : undefined);
  }, [applyAssetDocumentChange, documentId]);
  return { documentId, code, path, parentClass, assets, asset, commit };
}

type RegistryAssets = ReturnType<typeof useCodeDocument>["assets"];

/** An event member's description: its node's tooltip. */
function describeMember(member: { eventType?: string }): string | undefined {
  return member.eventType ? defaultNodeRegistry().get(member.eventType)?.description : undefined;
}

/** The source's analysis and its diagnostics against its Parent, as Play reports them. */
function useCodeDiagnostics(source: string, path: string, parentClass: string, payload: CodeAssetPayload, assets: RegistryAssets) {
  const tools = useCodeTools();
  const globalEvents = useGlobalEventCatalog();
  const assetTypes = useMemo(() => new Map(assets.map((entry) => [entry.header.guid, { type: entry.header.type }])), [assets]);
  return useMemo(() => {
    if (!tools || !path) return { analysis: null as CodeSourceAnalysis | null, diagnostics: [] as Diagnostic[], liveParent: parentClass };
    const codeAssets = new Map(assets.filter((entry) => entry.header.type === CODE_ASSET_TYPE).map((entry) => [classIdFromClassAsset(entry), entry]));
    const parentCatalog = codeParentCatalog(assets);
    const { diagnostics } = compileCodeDocumentsWith(tools, [{ path, content: { ...payload, source }, parentClassId: parentClass }], {
      parentOf: classParentLookup(assets),
      codeClassIds: new Set(codeAssets.keys()),
      // Code ancestors are not compiled with the tab; their saved headers list their methods.
      headerMethods: (classId) => headerCodeMethods(codeAssets.get(classId)),
      headerDispatchers: (classId) => headerDispatcherNames(codeAssets.get(classId)),
      parentCatalog,
      assetOf: (guid) => assetTypes.get(guid),
      globalEvents,
    });
    const analysis = tools.analyze(source, codeParentName(parentClass, parentCatalog));
    // The parent the source names, for completion: the saved one while `extends` names nothing it resolves to.
    const named = analysis.extendsName ? resolveCodeParent(analysis.extendsName, parentCatalog, classIdFromClassAsset({ path, header: { type: CODE_ASSET_TYPE, name: "" } })) : null;
    const liveParent = named && "parentClassId" in named ? named.parentClassId : parentClass;
    return { analysis, diagnostics, liveParent };
  }, [assets, assetTypes, globalEvents, parentClass, path, payload, source, tools]);
}

/**
 * A Code tab's whole content: the class's TypeScript in the code editor (with the touch key bar), kept above
 * the on-screen keyboard. There are no windows: the editor fills the tab. Typing commits after a pause, when
 * focus leaves the editor, when the tab stops being active and on Save; each commit is one Undo step. Problems
 * in the source show in a strip under the editor, and a tap on one moves the caret to its line; a missing `override`
 * has **Add Override**, which writes it as one Undo step. The tab
 * becoming active again puts the keyboard back in the editor, caret where it was.
 */
export function CodeAssetEditor({ active }: { active: boolean }) {
  const { documentId, code, path, parentClass, assets, commit } = useCodeDocument();
  const lock = useAuthoringLock();
  const latest = useRef(code);
  latest.current = code;
  const onCommit = useCallback((source: string) => commit({ ...latest.current, source }, "source"), [commit]);
  const { draft, setDraft, commit: flush } = useTextDraft(code.source, onCommit);
  const { analysis, diagnostics, liveParent } = useCodeDiagnostics(draft, path, parentClass, code, assets);
  // A problem's fix is its own Undo step: typing so far commits first, then the fixed source without a merge key.
  const fix = (entry: Diagnostic) => {
    const fixed = entry.bodyLine && entry.bodyColumn ? codeOverrideFix(draft, entry.bodyLine, entry.bodyColumn) : null;
    if (fixed === null) return;
    flush();
    setDraft(fixed);
    commit({ ...latest.current, source: fixed });
  };
  const [jump, setJump] = useState<{ line: number; column?: number } | undefined>(undefined);
  const validation = useOptionalValidation();
  // The engine functions Code calls are built in idle time once a Code tab shows, before the first completion.
  useEffect(() => void scheduleCodeNodeApiBuild(), []);

  useEffect(() => {
    if (draft === code.source) return;
    const timer = setTimeout(flush, IDLE_COMMIT_MS);
    return () => clearTimeout(timer);
  }, [code.source, draft, flush]);
  // The Code tab's rows in Compiler Results: the live problems in its source, while it is the active document.
  usePublishDocumentDiagnostics({
    active, documentId, path,
    // No analysis: the tools still load.
    diagnostics: analysis ? diagnostics : null,
    partial: diagnostics.some((row) => row.code === "code.syntax"),
  });
  const parents = useMemo(() => codeParentMembers(liveParent, assets), [assets, liveParent]);
  // A bare `this.` does not parse, so completion reads the class's members from the last source that did.
  const [parsed, setParsed] = useState<CodeSourceAnalysis | null>(null);
  if (analysis && analysis !== parsed && !analysis.diagnostics.some((entry) => entry.code === "code.syntax")) setParsed(analysis);
  const completions = useMemo(() => codeCompletionSource(parsed ?? analysis, parents, describeMember), [analysis, parents, parsed]);
  // A Session Report or Compiler Results row for this asset, or an error the game paused on, opens it at its line, and
  // column when it names one. An error's line stays underlined until the source changes.
  const focusLine = validation?.focusDiagnostic?.bodyLine;
  const focusColumn = validation?.focusDiagnostic?.bodyColumn;
  const focusError = validation?.focusDiagnostic?.severity === "error";
  const [stopped, setStopped] = useState<{ line: number; source: string } | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    // Choosing the same place again clears the focus first: the jump goes with it, or it would not move back there.
    setJump(focusLine ? { line: focusLine, column: focusColumn } : undefined);
    setStopped(focusLine && focusError ? { line: focusLine, source: draftRef.current } : null);
  }, [focusLine, focusColumn, focusError]);
  // A method chosen in Search Project opens at its line, once the source has been read.
  const search = useOptionalProjectSearch();
  const pendingMethod = search?.pendingTarget?.kind === "code-method" && search.pendingTarget.path === path ? search.pendingTarget.method : undefined;
  const clearPendingTarget = search?.clearPendingTarget;
  const setFocusDiagnostic = validation?.setFocusDiagnostic;
  useEffect(() => {
    if (pendingMethod === undefined || !analysis) return;
    const method = analysis.methods.find((entry) => entry.name === pendingMethod);
    if (method) {
      setFocusDiagnostic?.({
        severity: "info", code: "search", message: "Search result", assetGuid: path, graphId: documentId,
        bodyLine: method.line, bodyColumn: method.column,
      });
    }
    clearPendingTarget?.();
  }, [analysis, clearPendingTarget, documentId, path, pendingMethod, setFocusDiagnostic]);
  // Problems that name one token are underlined there too.
  const marks = useMemo(() => {
    const found: CodeEditorMark[] = diagnostics.flatMap((entry) => entry.bodyLine && entry.bodyColumn && entry.bodyLength
      ? [{ line: entry.bodyLine, column: entry.bodyColumn, length: entry.bodyLength, severity: entry.severity === "warning" ? "warning" : "error" }]
      : []);
    if (!stopped || stopped.source !== draft || found.some((mark) => mark.line === stopped.line)) return found;
    const text = draft.split("\n")[stopped.line - 1] ?? "";
    const start = text.length - text.trimStart().length;
    return [...found, { line: stopped.line, column: start + 1, length: text.trimEnd().length - start, severity: "error" as const }];
  }, [diagnostics, draft, stopped]);
  // A hidden tab may not fire blur, so leaving the tab commits; coming back focuses the editor.
  const areaRef = useRef<HTMLDivElement>(null);
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) flush();
    wasActive.current = active;
    if (!active) return;
    const frame = requestAnimationFrame(() => areaRef.current?.querySelector<HTMLElement>(".cm-content")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [active, flush]);

  if (code.sourceMissing) return <CodeSourceMissing documentId={documentId} path={path} parentClass={parentClass} assets={assets} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-testid="code-asset-editor">
      {/* Desktop only: elsewhere the tab has no toolbar row at all. */}
      {codeExternalEditorHost() && path ? (
        <div className="flex min-h-[var(--chrome-row,28px)] shrink-0 items-center justify-end gap-1 border-b bg-panel-header px-2" data-testid="code-toolbar">
          <CodeOpenExternally path={path} />
        </div>
      ) : null}
      {lock.readOnly ? (
        <div role="status" className="flex min-h-[var(--chrome-row,28px)] shrink-0 items-center gap-2 border-b bg-muted/40 px-2 text-xs text-muted-foreground" data-testid="code-read-only">
          <LockIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">{lock.reason}</span>
        </div>
      ) : null}
      <KeyboardAwareEditorArea ref={areaRef} className="min-h-0 flex-1 bg-background" {...draftArea(flush)} data-testid="code-source-editor">
        <LazyCodeBodyEditor
          language="typescript"
          ariaLabel="Code"
          value={draft}
          onChange={setDraft}
          bodyLine={jump?.line}
          bodyColumn={jump?.column}
          completionSource={completions}
          marks={marks}
          engineApi
          autoFocus={active}
        />
        {diagnostics.length > 0 ? (
          <div role="status" className="flex max-h-24 shrink-0 flex-col overflow-y-auto border-t bg-muted/40 py-0.5" data-testid="code-problems">
            {diagnostics.map((entry, index) => {
              const warning = entry.severity === "warning";
              return (
                <div key={`${entry.code}-${entry.bodyLine}-${index}`} className="flex min-h-[var(--chrome-row,28px)] items-center gap-1 pr-1 hover:bg-accent" data-testid="code-problem" data-severity={entry.severity}>
                  <button
                    type="button"
                    className={cn("flex min-w-0 flex-1 items-center gap-2 self-stretch px-2 text-left text-xs", warning ? "text-(--warning)" : "text-destructive")}
                    onClick={() => entry.bodyLine && setJump({ line: entry.bodyLine, column: entry.bodyColumn })}
                  >
                    {warning ? <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" /> : <CircleXIcon className="size-3.5 shrink-0" aria-hidden="true" />}
                    <span className="shrink-0 font-mono">{entry.bodyLine}:{entry.bodyColumn}</span>
                    <span className="min-w-0 truncate">{entry.message.replace(/^Line \d+: /, "")}</span>
                  </button>
                  {entry.code === CODE_OVERRIDE_KEYWORD ? (
                    <EditButton size="xs" variant="outline" className="shrink-0" onClick={() => fix(entry)} data-testid="code-problem-fix">Add Override</EditButton>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </KeyboardAwareEditorArea>
    </div>
  );
}

/**
 * A Code asset whose `.ts` file is missing (deleted or renamed outside the editor): one state line and a
 * button that gives the document the template source for its Parent; saving writes the file.
 */
function CodeSourceMissing({ documentId, path, parentClass, assets }: {
  documentId: string;
  path: string;
  parentClass: string;
  assets: RegistryAssets;
}) {
  const { restoreCodeSource } = useDocumentActions();
  const [error, setError] = useState<string | null>(null);
  const asset = assets.find((entry) => entry.path === path);
  const create = () => {
    // The names the project's other Code knows it and its Parent by.
    const className = asset ? codeClassNameFromAsset(asset) : "MyCode";
    // Written at once: it restores the missing file, so the asset is whole on disk and in an external editor.
    restoreCodeSource(documentId, codeTemplateSource(className, parentClass, classParentLookup(assets), codeParentName(parentClass, codeParentCatalog(assets))))
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-testid="code-asset-editor">
      <div role="status" className="flex flex-wrap items-center gap-2 p-2 text-xs" data-testid="code-source-missing">
        <CircleXIcon className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
        <span className="min-w-0">The source file {codeSourceFileName(path)} is missing.</span>
        <EditButton size="xs" variant="outline" onClick={create} data-testid="code-source-create">Create From Template</EditButton>
        {error ? <span role="alert" className="text-destructive">{error}</span> : null}
      </div>
    </div>
  );
}

/** Open in External Editor, on the desktop app only: the asset's `.ts` in the computer's default editor. */
function CodeOpenExternally({ path }: { path: string }) {
  const host = codeExternalEditorHost();
  const [error, setError] = useState<string | null>(null);
  if (!host || !path) return null;
  return (
    <>
      {error ? <span role="alert" className="max-w-64 truncate text-xs text-destructive" title={error}>{error}</span> : null}
      <IconActionButton
        label="Open in External Editor"
        data-testid="code-open-external"
        onClick={() => {
          setError(null);
          openCodeSourceExternally(host, path).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
        }}
      >
        <ExternalLinkIcon />
      </IconActionButton>
    </>
  );
}
