import {
  normalizeExtensionFields, resolveExtensionFieldValues,
  type AssetDocument, type ExtensionCodeFile, type ExtensionField, type ExtensionFieldValues,
} from "@haptic/assets";
import {
  evaluateExtensionBundle, EXTENSION_UI_HOST_MODULE, EXTENSION_UI_JSX_RUNTIME_MODULE, platformSymbols, type ExtensionJsonValue,
} from "@haptic/core";
import type { ComponentType } from "react";
import type { GlslToMaterialOptions, GlslToMaterialResult } from "@haptic/shader-graph";
import { editorBuildPlatform, type SaveFileResult } from "@haptic/vfs";
import { linkExtensionModules } from "./extension-modules";
import type { ExtensionPalettesApi } from "./extension-palettes-api";

export interface EditorExtensionEntry {
  id: string;
  /** Display name for errors and source URLs. */
  label?: string;
  /** Package-relative editor entry module. */
  entry: string;
  /** The package's code files; the entry may import them relatively. */
  files: readonly ExtensionCodeFile[];
  /** The extension's Project Settings values when it activates (`api.settings`). */
  settings?: ExtensionFieldValues;
}

export interface EditorExtensionCommand {
  id: string;
  title: string;
  description?: string;
  /** Dialog fields in the declarative schema (`normalizeExtensionFields`). */
  fields?: readonly unknown[];
  /**
   * Receives every field's value, typed by its field, and the menu context when
   * a menu entry ran it (`{}` otherwise); a returned string is shown when it completes.
   */
  execute(values: ExtensionFieldValues, context: ExtensionMenuContext): Promise<string | void> | string | void;
}

/** What a menu was opened on (selected assets, actors, nodes); plain data, frozen. */
export type ExtensionMenuContext = Readonly<Record<string, unknown>>;

export interface EditorExtensionCommandDescriptor {
  extensionId: string;
  id: string;
  title: string;
  description?: string;
  fields: readonly ExtensionField[];
}

export interface EditorExtensionServices {
  assets: {
    list(): Promise<{ path: string; type: string; name: string; guid: string }[]>;
    read(path: string): Promise<AssetDocument>;
    create(path: string, document: Pick<AssetDocument, "type" | "name" | "payload">): Promise<void>;
    update(path: string, document: AssetDocument): Promise<void>;
  };
  code: {
    read(path: string): Promise<string>;
    write(path: string, source: string): Promise<void>;
  };
  materials: {
    convertGlsl(source: string, options?: GlslToMaterialOptions): GlslToMaterialResult | Promise<GlslToMaterialResult>;
  };
  /** Files the person picks or saves; absent where the editor shows no picker (headless tests). */
  files?: ExtensionFileServices;
  /** The open project's color palettes. */
  palettes?: ExtensionPalettesApi;
  log?(extensionId: string, message: string): void;
}

/** A file the person picked: its name without folders, and every byte. */
export interface ExtensionPickedFile {
  name: string;
  bytes: Uint8Array;
}

export interface ExtensionOpenFilesOptions {
  /** File name extensions the picker offers, such as `[".gpl", ".ase"]`; iPhone and iPad offer every file. */
  extensions?: readonly string[];
  /** Lets the person pick several files; one by default. */
  multiple?: boolean;
}

/** Asks the person for files to read, and saves files where they choose, through the editor's own pickers. */
export interface ExtensionFileServices {
  /** Resolves to the picked files, or none when the person cancels. */
  open(options?: ExtensionOpenFilesOptions): Promise<ExtensionPickedFile[]>;
  /** Saves `data` as `name` the way this editor saves exports; text is written as UTF-8. */
  save(name: string, data: string | Uint8Array, type?: string): Promise<SaveFileResult>;
}

/** Props of a property editor an extension registers for its `custom` fields and the list fields that name it. */
export interface ExtensionPropertyEditorProps {
  value: ExtensionJsonValue;
  /** A list field's new value is resolved as the list (item ids, `minItems`, `maxItems`) before it is stored. */
  onChange(value: ExtensionJsonValue): void;
  field: Extract<ExtensionField, { type: "custom" | "list" }>;
  readOnly: boolean;
}

/** Props of a graph node body an extension registers; display-only. */
export interface ExtensionNodeBodyProps {
  nodeId: string;
  type: string;
  fields: Readonly<Record<string, ExtensionJsonValue>>;
  readOnly: boolean;
}

export type ExtensionPropertyEditor = ComponentType<ExtensionPropertyEditorProps>;
export type ExtensionNodeBody = ComponentType<ExtensionNodeBodyProps>;

export interface EditorExtensionApi {
  assets: EditorExtensionServices["assets"];
  code: EditorExtensionServices["code"];
  materials: EditorExtensionServices["materials"];
  files: ExtensionFileServices;
  palettes: ExtensionPalettesApi;
  /** This extension's Project Settings values, with field defaults filled in. */
  settings: {
    get(): ExtensionFieldValues;
    /** Calls `listener` after the values change; returns an unsubscribe function. */
    onChange(listener: (values: ExtensionFieldValues) => void): () => void;
  };
  registerCommand(command: EditorExtensionCommand): () => void;
  log(message: string): void;
  /** React components the editor renders for this extension; ids are scoped to it. Each returns an unregister function. */
  ui: {
    registerPropertyEditor(id: string, component: ExtensionPropertyEditor): () => void;
    registerNodeBody(id: string, component: ExtensionNodeBody): () => void;
  };
}

export interface EditorExtensionDiagnostic {
  extensionId: string;
  phase: "activate" | "command" | "dispose";
  message: string;
}

type Cleanup = () => void | Promise<void>;

/** Checks `files.open` options from extension code; extensions become lower case. */
function fileOpenOptions(options: unknown): ExtensionOpenFilesOptions {
  if (options === undefined) return {};
  if (typeof options !== "object" || options === null) throw new Error("files.open takes { extensions, multiple }.");
  const { extensions, multiple } = options as Record<string, unknown>;
  if (extensions !== undefined && (!Array.isArray(extensions)
    || !extensions.every((value) => typeof value === "string" && /^\.[A-Za-z0-9]+$/.test(value)))) {
    throw new Error("files.open extensions must be a list such as [\".gpl\", \".ase\"].");
  }
  return {
    ...(extensions ? { extensions: (extensions as string[]).map((value) => value.toLowerCase()) } : {}),
    multiple: multiple === true,
  };
}
type RegisteredCommand = EditorExtensionCommandDescriptor & Pick<EditorExtensionCommand, "execute">;
const EMPTY_VALUES: ExtensionFieldValues = Object.freeze({}) as ExtensionFieldValues;

/**
 * How long an extension's `activate`, and its cleanup, may take before the editor goes on without it: both run in the
 * extension service's queue, which Play and closing the project wait for.
 */
export const EXTENSION_LIFECYCLE_TIMEOUT_MS = 10_000;

interface ExtensionState {
  id: string;
  alive: boolean;
  /** Ends the wait for `activate` when the extension stops first. */
  onStopped?: () => void;
  ready: boolean;
  commands: Map<string, RegisteredCommand>;
  operations: Set<Promise<unknown>>;
  cleanup?: Cleanup;
  settings: ExtensionFieldValues;
  settingsListeners: Set<(values: ExtensionFieldValues) => void>;
  propertyEditors: Map<string, ExtensionPropertyEditor>;
  nodeBodies: Map<string, ExtensionNodeBody>;
}

async function evaluateExtension(entry: EditorExtensionEntry): Promise<(api: EditorExtensionApi) => unknown> {
  // Editor code runs in this editor, so its directives see this editor's platform.
  const bundle = await linkExtensionModules(entry.files, entry.entry, platformSymbols(editorBuildPlatform(), { editor: true }), "editor");
  // React and the editor's components load only for a bundle that imports them.
  const usesUi = bundle.modules.some((module) => Object.values(module.imports).some((target) => target === EXTENSION_UI_HOST_MODULE || target === EXTENSION_UI_JSX_RUNTIME_MODULE));
  const hostModules = usesUi ? (await import("./extension-ui-host-module")).extensionUiHostModules(entry.id) : {};
  // Extensions are trusted editor code, not a security sandbox. Every module is
  // CommonJS after linking, so ESM-transpiled and CommonJS entries both work.
  const exports = evaluateExtensionBundle(bundle, entry.label ?? entry.id, {}, hostModules);
  const activate = exports?.activate;
  if (typeof activate !== "function") {
    throw new Error("Extension entry must export an activate(api) function.");
  }
  return activate as (api: EditorExtensionApi) => unknown;
}

/** Settles as `work` does, or as "late" once the limit has passed. */
async function withinLifecycleTimeout<T>(work: Promise<T>): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), EXTENSION_LIFECYCLE_TIMEOUT_MS); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Owns commands and API lifetimes for trusted, editor-only extension code. */
export class EditorExtensionHost {
  private readonly services: EditorExtensionServices;
  private readonly states = new Map<string, ExtensionState>();
  private readonly diagnostics: EditorExtensionDiagnostic[] = [];
  private readonly listeners = new Set<() => void>();
  private disposed = false;
  private disposal: Promise<void> | null = null;
  private uiChanges = 0;

  constructor(services: EditorExtensionServices) {
    this.services = services;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private notifyChange(): void {
    for (const listener of this.listeners) listener();
  }

  listCommands(): EditorExtensionCommandDescriptor[] {
    return [...this.states.values()].filter((state) => state.ready && state.alive)
      .flatMap((state) => [...state.commands.values()].map((command) => ({
        extensionId: command.extensionId,
        id: command.id,
        title: command.title,
        description: command.description,
        fields: command.fields.map((field) => ({ ...field })),
      })));
  }

  getDiagnostics(): EditorExtensionDiagnostic[] {
    return this.diagnostics.map((diagnostic) => ({ ...diagnostic }));
  }

  /**
   * Advances whenever the property editors or node bodies any active extension
   * offers change (registered, removed, or gone with their extension).
   */
  get uiRevision(): number {
    return this.uiChanges;
  }

  /** The property editor an active extension registered as `id`. */
  propertyEditor(extensionId: string, id: string): ExtensionPropertyEditor | undefined {
    const state = this.states.get(extensionId);
    return state?.ready && this.isCurrent(state) ? state.propertyEditors.get(id) : undefined;
  }

  /** The node body an active extension registered as `id`. */
  nodeBody(extensionId: string, id: string): ExtensionNodeBody | undefined {
    const state = this.states.get(extensionId);
    return state?.ready && this.isCurrent(state) ? state.nodeBodies.get(id) : undefined;
  }

  async activate(entry: EditorExtensionEntry): Promise<boolean> {
    if (this.disposed) throw new Error("The extension host has been disposed.");
    if (!entry.id.trim()) throw new Error("An extension ID is required.");
    const previous = this.states.get(entry.id);
    const state: ExtensionState = {
      id: entry.id, alive: true, ready: false, commands: new Map(), operations: new Set(),
      settings: Object.freeze({ ...(entry.settings ?? EMPTY_VALUES) }), settingsListeners: new Set(),
      propertyEditors: new Map(), nodeBodies: new Map(),
    };
    this.states.set(entry.id, state);
    if (previous) {
      this.retireUi(previous);
      this.notifyChange();
      await this.disposeState(previous);
    }
    if (!this.isCurrent(state)) return false;
    try {
      const activate = await evaluateExtension(entry);
      if (!this.isCurrent(state)) return false;
      const cleanup = await this.runActivate(state, activate, entry.label ?? entry.id);
      if (cleanup !== undefined && typeof cleanup !== "function") {
        throw new Error("activate(api) must return a cleanup function or nothing.");
      }
      state.cleanup = cleanup as Cleanup | undefined;
      if (!this.isCurrent(state)) {
        await this.disposeState(state);
        return false;
      }
      state.ready = true;
      // Components registered while activating become available now.
      if (state.propertyEditors.size > 0 || state.nodeBodies.size > 0) this.uiChanges += 1;
      this.clearDiagnostics(state.id, "activate");
      this.clearDiagnostics(state.id, "command");
      this.notifyChange();
      return true;
    } catch (error) {
      if (this.isCurrent(state)) {
        this.recordDiagnostic(state, "activate", error);
        this.states.delete(state.id);
      }
      await this.disposeState(state);
      return false;
    }
  }

  /**
   * Waits for `activate`, but no longer than the extension lives or the time limit: a stopped or slow extension's own
   * promise may never settle. One that settles later is cleaned up then.
   */
  private async runActivate(
    state: ExtensionState,
    activate: (api: EditorExtensionApi) => unknown,
    label: string,
  ): Promise<unknown> {
    const running = (async () => activate(this.createApi(state)))();
    const stopped = new Promise<"stopped">((resolve) => { state.onStopped = () => resolve("stopped"); });
    const outcome = await withinLifecycleTimeout(Promise.race([running.then((cleanup) => ({ cleanup })), stopped]));
    if (typeof outcome === "object") return outcome.cleanup;
    void running.then((cleanup) => {
      if (typeof cleanup === "function") return this.runCleanup(state, cleanup as Cleanup);
    }, () => undefined);
    if (outcome === "stopped") return undefined;
    throw new Error(`"${label}" did not finish starting within ${EXTENSION_LIFECYCLE_TIMEOUT_MS / 1000} seconds, so it was stopped. Turn it off and on again to retry.`);
  }

  /** New Project Settings values for an active extension; its `api.settings` listeners run when they differ. */
  updateSettings(extensionId: string, values: ExtensionFieldValues): void {
    const state = this.states.get(extensionId);
    if (!state || !this.isCurrent(state)) return;
    if (JSON.stringify(state.settings) === JSON.stringify(values)) return;
    state.settings = Object.freeze({ ...values });
    for (const listener of [...state.settingsListeners]) {
      try {
        listener(state.settings);
      } catch (error) {
        this.recordDiagnostic(state, "command", error);
      }
    }
  }

  async deactivate(extensionId: string): Promise<void> {
    const state = this.states.get(extensionId);
    if (!state) return;
    this.states.delete(extensionId);
    this.retireUi(state);
    this.notifyChange();
    await this.disposeState(state);
  }

  /** Stops every extension at once; resolves, for every caller, once their cleanups and API calls have settled. */
  dispose(): Promise<void> {
    this.disposal ??= this.disposeNow();
    return this.disposal;
  }
  private async disposeNow(): Promise<void> {
    this.disposed = true;
    const states = [...this.states.values()].reverse();
    this.states.clear();
    // Invalidate every API synchronously before any asynchronous cleanup.
    for (const state of states) {
      this.retireUi(state);
      state.alive = false;
      state.onStopped?.();
      state.commands.clear();
    }
    if (states.length > 0) this.notifyChange();
    for (const state of states) await this.disposeState(state);
  }

  /** Runs a command; resolves to the message it returned, if any. */
  async run(extensionId: string, commandId: string, values: Readonly<Record<string, unknown>> = {}, context: ExtensionMenuContext = {}): Promise<string | undefined> {
    const state = this.states.get(extensionId);
    const command = state?.ready ? state.commands.get(commandId) : undefined;
    if (!state || !command) throw new Error(`Extension command is unavailable: ${extensionId}/${commandId}`);
    this.assertCurrent(state);
    // Each field gets a value of its own type; anything else falls back to the field default.
    const input = Object.assign(Object.create(null) as ExtensionFieldValues, resolveExtensionFieldValues(command.fields, values));
    for (const field of command.fields) {
      if (field.required && typeof input[field.id] === "string" && !(input[field.id] as string).trim()) throw new Error(`${field.label} is required.`);
    }
    try {
      const result = await command.execute(input, Object.freeze(structuredClone({ ...context })));
      this.assertCurrent(state);
      if (this.clearDiagnostics(state.id, "command")) this.notifyChange();
      return typeof result === "string" && result.trim() ? result : undefined;
    } catch (error) {
      if (this.isCurrent(state)) {
        this.recordDiagnostic(state, "command", error);
      }
      throw error;
    }
  }

  private isCurrent(state: ExtensionState): boolean {
    return state.alive && !this.disposed && this.states.get(state.id) === state;
  }

  private assertCurrent(state: ExtensionState): void {
    if (!this.isCurrent(state)) throw new Error(`Extension ${state.id} is no longer active.`);
  }

  private recordDiagnostic(state: ExtensionState, phase: EditorExtensionDiagnostic["phase"], error: unknown): void {
    this.clearDiagnostics(state.id, phase);
    this.diagnostics.push({ extensionId: state.id, phase, message: error instanceof Error ? error.message : String(error) });
    this.notifyChange();
  }

  private clearDiagnostics(extensionId: string, phase: EditorExtensionDiagnostic["phase"]): boolean {
    const previousLength = this.diagnostics.length;
    for (let index = this.diagnostics.length - 1; index >= 0; index -= 1) {
      if (this.diagnostics[index].extensionId === extensionId && this.diagnostics[index].phase === phase) {
        this.diagnostics.splice(index, 1);
      }
    }
    return this.diagnostics.length !== previousLength;
  }

  /** A ready extension whose components were offered stops offering them: consumers re-read. */
  private retireUi(state: ExtensionState): void {
    if (state.ready && (state.propertyEditors.size > 0 || state.nodeBodies.size > 0)) this.uiChanges += 1;
  }

  private async runCleanup(state: ExtensionState, cleanup: Cleanup): Promise<void> {
    try {
      const outcome = await withinLifecycleTimeout((async () => { await cleanup(); })());
      if (outcome === "late") throw new Error(`its cleanup did not finish within ${EXTENSION_LIFECYCLE_TIMEOUT_MS / 1000} seconds`);
    } catch (error) {
      this.recordDiagnostic(state, "dispose", error);
    }
  }

  private async disposeState(state: ExtensionState): Promise<void> {
    state.alive = false;
    state.onStopped?.();
    state.commands.clear();
    state.settingsListeners.clear();
    state.propertyEditors.clear();
    state.nodeBodies.clear();
    const cleanup = state.cleanup;
    state.cleanup = undefined;
    if (cleanup) await this.runCleanup(state, cleanup);
    // Project storage may be released/rebound only after already-started API I/O settles.
    await Promise.allSettled([...state.operations]);
  }

  private createApi(state: ExtensionState): EditorExtensionApi {
    const guarded = <T>(action: () => T | Promise<T>): Promise<T> => {
      const pending = (async () => {
        this.assertCurrent(state);
        const result = await action();
        this.assertCurrent(state);
        return result;
      })();
      state.operations.add(pending);
      void pending.then(() => state.operations.delete(pending), () => state.operations.delete(pending));
      return pending;
    };
    // A picker or save dialog waits on the person, so disposal never waits for one; a stopped extension still gets nothing.
    const interactive = async <T>(action: () => Promise<T>): Promise<T> => {
      this.assertCurrent(state);
      const result = await action();
      this.assertCurrent(state);
      return result;
    };
    return {
      assets: {
        list: () => guarded(() => this.services.assets.list()),
        read: (path) => guarded(() => this.services.assets.read(path)),
        create: (path, document) => guarded(() => this.services.assets.create(path, document)),
        update: (path, document) => guarded(() => this.services.assets.update(path, document)),
      },
      code: {
        read: (path) => guarded(() => this.services.code.read(path)),
        write: (path, source) => guarded(() => this.services.code.write(path, source)),
      },
      materials: {
        convertGlsl: (source, options) => guarded(() => this.services.materials.convertGlsl(source, options)),
      },
      files: {
        open: (options) => interactive(async () => this.requireService("files").open(fileOpenOptions(options))),
        save: (name, data, type) => interactive(async () => {
          if (typeof name !== "string" || !name.trim()) throw new Error("files.save needs a file name.");
          if (typeof data !== "string" && !(data instanceof Uint8Array)) throw new Error("files.save needs text or a Uint8Array.");
          return this.requireService("files").save(name, data, typeof type === "string" ? type : undefined);
        }),
      },
      palettes: {
        list: () => { this.assertCurrent(state); return this.requireService("palettes").list(); },
        add: (source) => { this.assertCurrent(state); return this.requireService("palettes").add(source); },
        serialize: (source) => this.requireService("palettes").serialize(source),
        parse: (text) => this.requireService("palettes").parse(text),
      },
      log: (message) => {
        this.assertCurrent(state);
        this.services.log?.(state.id, String(message));
      },
      settings: {
        get: () => {
          this.assertCurrent(state);
          return state.settings;
        },
        onChange: (listener) => {
          this.assertCurrent(state);
          if (typeof listener !== "function") throw new Error("settings.onChange needs a function.");
          state.settingsListeners.add(listener);
          return () => { state.settingsListeners.delete(listener); };
        },
      },
      registerCommand: (command) => {
        this.assertCurrent(state);
        if (!command || typeof command.id !== "string" || !command.id.trim()
          || typeof command.title !== "string" || !command.title.trim() || typeof command.execute !== "function") {
          throw new Error("Extension commands need an ID, a title, and an execute function.");
        }
        if (state.commands.has(command.id)) throw new Error(`Duplicate extension command: ${command.id}`);
        let fields: ExtensionField[];
        try {
          fields = normalizeExtensionFields(command.fields);
        } catch (cause) {
          throw new Error(`Command ${command.id}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
        }
        const registered = { ...command, fields, extensionId: state.id };
        state.commands.set(command.id, registered);
        if (state.ready) this.notifyChange();
        return () => {
          if (state.commands.get(command.id) === registered) {
            state.commands.delete(command.id);
            if (state.ready) this.notifyChange();
          }
        };
      },
      ui: {
        registerPropertyEditor: (id, component) => this.registerUi(state, state.propertyEditors, "property editor", "registerPropertyEditor", id, component),
        registerNodeBody: (id, component) => this.registerUi(state, state.nodeBodies, "node body", "registerNodeBody", id, component),
      },
    };
  }

  private requireService<K extends "files" | "palettes">(name: K): NonNullable<EditorExtensionServices[K]> {
    const service = this.services[name];
    if (!service) throw new Error(`${name} is not available in this editor.`);
    return service;
  }

  /** Adds a component to one of the extension's registries; the returned function removes exactly that registration. */
  private registerUi<T>(state: ExtensionState, registry: Map<string, T>, what: string, method: string, id: unknown, component: T): () => void {
    this.assertCurrent(state);
    if (typeof id !== "string" || !id.trim()) throw new Error(`ui.${method} needs a ${what} id: a non-empty string.`);
    if (typeof component !== "function") throw new Error(`ui.${method}(${JSON.stringify(id)}) needs a React component (a function or class).`);
    if (registry.has(id)) throw new Error(`Duplicate ${what}: ${id}. Call the function the first registration returned to remove it first.`);
    registry.set(id, component);
    this.uiChanged(state);
    return () => {
      if (registry.get(id) !== component) return;
      registry.delete(id);
      this.uiChanged(state);
    };
  }

  /** Registrations of a ready extension take effect at once; earlier ones when activation completes. */
  private uiChanged(state: ExtensionState): void {
    if (!state.ready || !this.isCurrent(state)) return;
    this.uiChanges += 1;
    this.notifyChange();
  }
}
