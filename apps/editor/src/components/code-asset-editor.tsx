import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  CODE_ASSET_TYPE,
  MAX_CODE_TICK_INTERVAL_SECONDS,
  codeSourceFileName,
  normalizeCodeAsset,
  type CodeAssetPayload,
} from "@haptic/core";
import { PanelFrame, PropertyGrid, commitOnFocusLeave, useTextDraft, type PropertyRow } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@haptic/ui/components/dialog";
import { cn } from "@haptic/ui/lib/utils";
import type { Diagnostic } from "@haptic/scripting";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useOptionalValidation } from "../context/validation-context";
import { asRecord } from "../lib/as-record";
import { walkAncestry } from "@haptic/editor-kit";
import { classIdFromClassAsset, classParentLookup } from "../lib/class-asset-lookup";
import { codeFieldType } from "../lib/code-compile";
import { scheduleCodeNodeApiBuild } from "../lib/code-api";
import { codeCompletionSource } from "../lib/code-completions";
import { codeExternalEditorHost, openCodeSourceExternally } from "../lib/code-external-editor";
import { codeEngineBaseOf, codeEngineMembersFor } from "../lib/code-members";
import type { CodeAncestorMethod, CodeParentMembers } from "../lib/code-override-completions";
import { codeTemplateSource } from "../lib/code-template";
import { CODE_EXTENDS_PARENT, codeSourceForParent, replaceSourceRange, type CodeSourceAnalysis } from "../lib/code-source";
import { loadCodeTools, type CodeTools } from "../lib/code-tools";
import { variableDefaultPropertyRows } from "../lib/graph-inspector";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { defaultNodeRegistry } from "../services/graph-validation";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { KeyboardAwareEditorArea } from "./keyboard-aware-editor-area";
import { LazyCodeBodyEditor } from "./lazy-code-editors";
import { ParentClassPicker } from "./parent-class-picker";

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
  const { applyAssetDocumentChange, reparentClassDocument } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const code = normalizeCodeAsset(asRecord(doc?.content));
  const path = doc?.ref.path ?? "";
  // The registry lists its current catalog; the epoch says when that changed.
  const assets = useMemo(() => {
    void registryEpoch;
    return assetRegistry?.list() ?? [];
  }, [assetRegistry, registryEpoch]);
  const asset = assets.find((entry) => entry.path === path);
  const parentClass = asset?.header.parentClass ?? "Object";
  const commit = useCallback((next: CodeAssetPayload, field?: string) => {
    void applyAssetDocumentChange(documentId, normalizeCodeAsset(next) as unknown as Record<string, unknown>, field ? `code:${field}` : undefined);
  }, [applyAssetDocumentChange, documentId]);
  return { documentId, code, path, parentClass, assets, asset, commit, reparent: reparentClassDocument };
}

type RegistryAssets = ReturnType<typeof useCodeDocument>["assets"];

/** The public methods a saved Code asset's header lists (`CodeHeaderMeta.codeMethods`). */
function headerCodeMethods(asset: RegistryAssets[number] | undefined): CodeAncestorMethod[] {
  const methods = (asset?.header.payload as { codeMethods?: unknown } | undefined)?.codeMethods;
  return Array.isArray(methods) ? methods.filter((method): method is CodeAncestorMethod =>
    typeof method === "object" && method !== null && typeof (method as CodeAncestorMethod).name === "string" && Array.isArray((method as CodeAncestorMethod).params)) : [];
}

/** The class's parents' members, as override and `super.` completion offer them: the engine base's, then its Code ancestors'. */
function codeParentMembers(parentClass: string, assets: RegistryAssets): CodeParentMembers {
  const parentOf = classParentLookup(assets);
  const byClassId = new Map(assets.filter((entry) => entry.header.type === CODE_ASSET_TYPE).map((entry) => [classIdFromClassAsset(entry), entry]));
  const ancestorMethods = walkAncestry(parentClass, parentOf).flatMap((id) => headerCodeMethods(byClassId.get(id)));
  return { members: codeEngineMembersFor(parentClass, parentOf), ancestorMethods, engineBase: codeEngineBaseOf(parentClass, parentOf) };
}

/** An event member's description: its node's tooltip. */
function describeMember(member: { eventType?: string }): string | undefined {
  return member.eventType ? defaultNodeRegistry().get(member.eventType)?.description : undefined;
}

/** The source's analysis and its diagnostics against its Parent, as Play reports them. */
function useCodeDiagnostics(source: string, path: string, parentClass: string, payload: CodeAssetPayload, assets: RegistryAssets) {
  const tools = useCodeTools();
  return useMemo(() => {
    if (!tools || !path) return { analysis: null as CodeSourceAnalysis | null, diagnostics: [] as Diagnostic[] };
    const codeAssets = new Map(assets.filter((entry) => entry.header.type === CODE_ASSET_TYPE).map((entry) => [classIdFromClassAsset(entry), entry]));
    const { diagnostics } = compileCodeDocumentsWith(tools, [{ path, content: { ...payload, source }, parentClassId: parentClass }], {
      parentOf: classParentLookup(assets),
      codeClassIds: new Set(codeAssets.keys()),
      // Code ancestors are not compiled with the tab; their saved headers list their methods.
      headerMethods: (classId) => headerCodeMethods(codeAssets.get(classId)).map((method) => method.name),
    });
    return { analysis: tools.analyze(source, parentClass), diagnostics };
  }, [assets, parentClass, path, payload, source, tools]);
}

/**
 * The Code window: the class's TypeScript in the code editor (with the touch key bar), kept above
 * the on-screen keyboard. Typing commits after a pause, when focus leaves the editor and on Save;
 * each commit is one Undo step. Problems in the source show in a strip under the editor, and a
 * tap on one moves the caret to its line.
 */
export function CodeSourcePanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId, code, path, parentClass, assets, commit } = useCodeDocument();
  const latest = useRef(code);
  latest.current = code;
  const onCommit = useCallback((source: string) => commit({ ...latest.current, source }, "source"), [commit]);
  const { draft, setDraft, commit: flush } = useTextDraft(code.source, onCommit);
  const { analysis, diagnostics } = useCodeDiagnostics(draft, path, parentClass, code, assets);
  const [jumpLine, setJumpLine] = useState<number | undefined>(undefined);
  const validation = useOptionalValidation();
  const setDiagnostics = validation?.setDiagnostics;
  // The engine functions Code calls are built in idle time once a Code tab shows, before the first completion.
  useEffect(() => void scheduleCodeNodeApiBuild(), []);

  useEffect(() => {
    if (draft === code.source) return;
    const timer = setTimeout(flush, IDLE_COMMIT_MS);
    return () => clearTimeout(timer);
  }, [code.source, draft, flush]);
  // The Code tab's own Compiler Results list: the live problems in its source.
  useEffect(() => {
    setDiagnostics?.(diagnostics);
  }, [diagnostics, setDiagnostics]);
  const parents = useMemo(() => codeParentMembers(parentClass, assets), [assets, parentClass]);
  const completions = useMemo(() => codeCompletionSource(analysis, parents, describeMember), [analysis, parents]);
  // Problems that name one token are underlined there too.
  const marks = useMemo(() => diagnostics.flatMap((entry) => entry.bodyLine && entry.bodyColumn && entry.bodyLength
    ? [{ line: entry.bodyLine, column: entry.bodyColumn, length: entry.bodyLength, severity: entry.severity === "warning" ? "warning" as const : "error" as const }]
    : []), [diagnostics]);
  // A Session Report or Compiler Results row for this asset opens it at the row's line.
  const focusLine = validation?.focusDiagnostic?.bodyLine;
  useEffect(() => {
    if (focusLine) setJumpLine(focusLine);
  }, [focusLine]);

  if (code.sourceMissing) return <CodeSourceMissing documentId={documentId} path={path} parentClass={parentClass} assets={assets} />;

  return (
    <PanelFrame data-testid="code-source-panel">
      <KeyboardAwareEditorArea className="h-full bg-background" onBlur={commitOnFocusLeave(flush)} data-testid="code-source-editor">
        <LazyCodeBodyEditor
          language="typescript"
          ariaLabel="Code"
          value={draft}
          onChange={setDraft}
          bodyLine={jumpLine}
          completionSource={completions}
          marks={marks}
        />
        {diagnostics.length > 0 ? (
          <div role="status" className="flex max-h-24 shrink-0 flex-col overflow-y-auto border-t bg-muted/40 py-0.5" data-testid="code-problems">
            {diagnostics.map((entry, index) => {
              const warning = entry.severity === "warning";
              // A Parent renamed outside this source: one click writes its current name.
              const update = entry.code === CODE_EXTENDS_PARENT && analysis?.extendsRange ? analysis.extendsRange : null;
              return (
                <div key={`${entry.code}-${entry.bodyLine}-${index}`} className="flex min-h-[var(--chrome-row,28px)] items-center gap-1 pr-1 hover:bg-accent" data-testid="code-problem" data-severity={entry.severity}>
                  <button
                    type="button"
                    className={cn("flex min-w-0 flex-1 items-center gap-2 self-stretch px-2 text-left text-xs", warning ? "text-(--warning)" : "text-destructive")}
                    onClick={() => setJumpLine(entry.bodyLine)}
                  >
                    {warning ? <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" /> : <CircleXIcon className="size-3.5 shrink-0" aria-hidden="true" />}
                    <span className="shrink-0 font-mono">{entry.bodyLine}:{entry.bodyColumn}</span>
                    <span className="min-w-0 truncate">{entry.message.replace(/^Line \d+: /, "")}</span>
                  </button>
                  {update ? (
                    <Button
                      size="xs"
                      variant="outline"
                      className="shrink-0"
                      data-testid="code-problem-update"
                      onClick={() => {
                        const source = replaceSourceRange(draft, update, parentClass);
                        setDraft(source);
                        commit({ ...latest.current, source }, "parent");
                      }}
                    >
                      Update
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </KeyboardAwareEditorArea>
    </PanelFrame>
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
    const className = asset ? classIdFromClassAsset(asset) : "MyCode";
    // Written at once: it restores the missing file, so the asset is whole on disk and in an external editor.
    restoreCodeSource(documentId, codeTemplateSource(className, parentClass, classParentLookup(assets)))
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };
  return (
    <PanelFrame data-testid="code-source-panel">
      <div role="status" className="flex flex-wrap items-center gap-2 p-2 text-xs" data-testid="code-source-missing">
        <CircleXIcon className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
        <span className="min-w-0">The source file {codeSourceFileName(path)} is missing.</span>
        <Button size="xs" variant="outline" onClick={create} data-testid="code-source-create">Create From Template</Button>
        {error ? <span role="alert" className="text-destructive">{error}</span> : null}
      </div>
    </PanelFrame>
  );
}

/** Open in External Editor, on the desktop app only: the asset's `.ts` in the computer's default editor. */
function CodeOpenExternally({ path }: { path: string }) {
  const host = codeExternalEditorHost();
  const [error, setError] = useState<string | null>(null);
  if (!host || !path) return null;
  return (
    <div className="flex flex-col gap-1">
      <Button
        size="xs"
        variant="outline"
        className="self-start"
        data-testid="code-open-external"
        onClick={() => {
          setError(null);
          openCodeSourceExternally(host, path).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
        }}
      >
        Open in External Editor
      </Button>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

/** A field's row value: the asset's default, else its initialiser. */
function fieldValue(code: CodeAssetPayload, field: CodeSourceAnalysis["fields"][number]): unknown {
  return Object.hasOwn(code.defaults, field.name) ? code.defaults[field.name] : field.literal;
}

/**
 * The Code asset's settings the source does not hold: Class Name (written into the source), Parent
 * (the header parent, also written into the source's `extends`), Tick and the Defaults of its
 * fields, each resettable to the field's initialiser.
 */
export function CodeInspectorPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId, code, parentClass, assets, asset, commit, reparent } = useCodeDocument();
  const tools = useCodeTools();
  const analysis = tools ? tools.analyze(code.source, parentClass) : null;
  const [pickParent, setPickParent] = useState(false);
  const [parentError, setParentError] = useState<string | null>(null);
  const [pendingParent, setPendingParent] = useState(parentClass);
  const touchSizing = usePhoneTouchSizing();
  const classId = asset ? classIdFromClassAsset(asset) : "";

  const rows: PropertyRow[] = [
    {
      kind: "text",
      id: "code-class-name",
      label: "Class Name",
      value: analysis?.className ?? "",
      disabled: !analysis?.classNameRange,
      onChange: () => undefined,
      onCommit: (next) => {
        const name = next.trim();
        if (!analysis?.classNameRange || !/^[A-Za-z_$][\w$]*$/.test(name) || name === analysis.className) return;
        commit({ ...code, source: replaceSourceRange(code.source, analysis.classNameRange, name) }, "class-name");
      },
    },
    {
      kind: "asset",
      id: "code-parent",
      label: "Parent",
      value: parentClass,
      displayLabel: parentClass,
      visual: { classId: parentClass, family: "class" },
      error: parentError ?? undefined,
      onPick: () => { setPendingParent(parentClass); setPickParent(true); },
      onChange: () => undefined,
    },
    {
      kind: "boolean",
      id: "code-tick-enabled",
      label: "Tick Enabled",
      value: code.tickEnabled,
      defaultValue: true,
      onChange: (next) => commit({ ...code, tickEnabled: next }, "tick-enabled"),
    },
    {
      kind: "number",
      id: "code-tick-interval",
      label: "Tick Interval",
      value: code.tickInterval,
      defaultValue: 0,
      min: 0,
      max: MAX_CODE_TICK_INTERVAL_SECONDS,
      unit: "s",
      disabled: !code.tickEnabled,
      onChange: (next) => commit({ ...code, tickInterval: next }, "tick-interval"),
    },
  ];

  const defaultRows: PropertyRow[] = (analysis?.fields ?? []).flatMap((field) => {
    const typeId = codeFieldType(field);
    const change = (next: unknown) => {
      const defaults = { ...code.defaults };
      // The initialiser's value needs no default.
      if (!field.computed && JSON.stringify(next) === JSON.stringify(field.literal)) delete defaults[field.name];
      else defaults[field.name] = next;
      commit({ ...code, defaults }, `default:${field.name}`);
    };
    const built = variableDefaultPropertyRows(typeId, fieldValue(code, field), change, { label: field.variable, pinId: `code-default-${field.name}` });
    const resets = field.computed ? [] : variableDefaultPropertyRows(typeId, field.literal, () => undefined, { label: field.variable, pinId: `code-default-${field.name}` });
    return built.map((row, index) => ({
      ...row,
      ...(resets[index] && "value" in resets[index]! ? { defaultValue: resets[index]!.value } : {}),
    }) as PropertyRow);
  });

  const chooseParent = async (next: string) => {
    setPickParent(false);
    if (next === parentClass) return;
    const error = await reparent(documentId, next);
    setParentError(error);
    // The source's `extends` follows the Parent and nothing else changes: methods the new Parent never
    // calls, and `super` calls it cannot answer, are reported in the Code window.
    if (!error && analysis?.extendsRange) {
      commit({ ...code, source: codeSourceForParent(code.source, analysis, next) }, "parent");
    }
  };

  return (
    <PanelFrame data-testid="code-inspector-panel">
      <div className="flex flex-col gap-3 p-2">
        <CodeOpenExternally path={asset?.path ?? ""} />
        <PropertyGrid rows={rows} />
        {defaultRows.length > 0 ? <PropertyGrid title="Defaults" rows={defaultRows} data-testid="code-defaults" /> : null}
      </div>
      <Dialog open={pickParent} onOpenChange={setPickParent}>
        <DialogContent className="h-[70dvh] w-[min(28rem,calc(100vw-2rem))]" bodyClassName="flex flex-col gap-0 overflow-hidden p-0" data-testid="code-parent-dialog">
          <DialogHeader className="shrink-0 border-b py-2 pl-3">
            <DialogTitle>Choose Parent</DialogTitle>
          </DialogHeader>
          <ParentClassPicker
            type="Code"
            assets={assets.filter((entry) => classIdFromClassAsset(entry) !== classId)}
            value={pendingParent}
            onChange={setPendingParent}
            label="Parent"
            touchSizing={touchSizing}
            open={pickParent}
          />
          <div className="flex shrink-0 justify-end gap-2 border-t bg-muted/40 px-4 py-3">
            <Button type="button" variant="outline" size={touchSizing ? "touch" : "default"} onClick={() => setPickParent(false)}>Cancel</Button>
            <Button type="button" size={touchSizing ? "touch" : "default"} onClick={() => void chooseParent(pendingParent)} data-testid="code-parent-choose">Choose</Button>
          </div>
        </DialogContent>
      </Dialog>
    </PanelFrame>
  );
}
