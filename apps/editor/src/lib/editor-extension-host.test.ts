import type { AssetDocument } from "@haptic/assets";
import { convertGlslToMaterial } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorExtensionHost, type EditorExtensionApi, type EditorExtensionServices } from "./editor-extension-host";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  const assets = new Map<string, AssetDocument>([["Content/Original.hasset", {
    type: "Material", name: "Original", guid: "original-guid", version: 1, payload: { roughness: 0.5 },
  }]]);
  const code = new Map([["Code/game.ts", "export const speed = 1;"]]);
  const services: EditorExtensionServices = {
    assets: {
      list: async () => [...assets].map(([path, document]) => ({ path, type: document.type, name: document.name, guid: document.guid })),
      read: async (path) => {
        const document = assets.get(path);
        if (!document) throw new Error(`Missing asset: ${path}`);
        return structuredClone(document);
      },
      create: async (path, document) => {
        if (assets.has(path)) throw new Error(`Asset exists: ${path}`);
        assets.set(path, { ...structuredClone(document), guid: "new-guid", version: 1 });
      },
      update: async (path, document) => {
        if (!assets.has(path)) throw new Error(`Missing asset: ${path}`);
        assets.set(path, structuredClone(document));
      },
    },
    code: {
      read: async (path) => code.get(path) ?? "",
      write: async (path, source) => { code.set(path, source); },
    },
    materials: { convertGlsl: convertGlslToMaterial },
  };
  return { assets, code, services, host: new EditorExtensionHost(services) };
}

/** A package whose entry is `path`, plus any other files it may import. */
function entry(id: string, path: string, source: string, files: Record<string, string> = {}) {
  return { id, entry: path, files: [{ path, source }, ...Object.entries(files).map(([file, text]) => ({ path: file, source: text }))] };
}

afterEach(() => vi.unstubAllGlobals());

describe("EditorExtensionHost", () => {
  it("runs an ESM JavaScript extension against asset and project-code APIs", async () => {
    const { host, assets, code } = fixture();
    expect(await host.activate(entry("asset-tools", "index.js", `
      export function activate(api) {
        api.registerCommand({ id: "edit", title: "Edit Assets", execute: async () => {
          const [entry] = await api.assets.list();
          const document = await api.assets.read(entry.path);
          document.payload.roughness = 0.8;
          await api.assets.update(entry.path, document);
          await api.assets.create("Content/Copy.hasset", { type: document.type, name: "Copy", payload: document.payload });
          const source = await api.code.read("Code/game.ts");
          await api.code.write("Code/game.ts", source.replace("1", "2"));
        }});
      }
    `))).toBe(true);

    await host.run("asset-tools", "edit");

    expect(assets.get("Content/Original.hasset")?.payload).toEqual({ roughness: 0.8 });
    expect(assets.get("Content/Copy.hasset")).toEqual({
      type: "Material", name: "Copy", guid: "new-guid", version: 1, payload: { roughness: 0.8 },
    });
    expect(code.get("Code/game.ts")).toBe("export const speed = 2;");
    expect(host.getDiagnostics()).toEqual([]);
  });

  it("transpiles typed TypeScript and supplies command defaults and conversion options", async () => {
    const { host, assets } = fixture();
    expect(await host.activate(entry("convert", "entry.ts", `
      type Values = Record<string, string>;
      export function activate(api: {
        registerCommand(command: { id: string; title: string; fields: object[]; execute: (values: Values) => Promise<void> }): void;
        materials: { convertGlsl(source: string, options: object): Promise<Record<string, unknown>> };
        assets: { create(path: string, document: object): Promise<void> };
      }): void {
        api.registerCommand({ id: "convert", title: "Convert", fields: [
          { id: "source", label: "GLSL Source", type: "multiline", required: true },
          { id: "name", label: "Name", type: "text", default: "Converted" },
        ], execute: async (values: Values): Promise<void> => {
          const result = await api.materials.convertGlsl(values.source, { name: values.name, bindings: { uTime: "time" } });
          if (!result.ok) throw new Error("Conversion failed");
          await api.assets.create("Content/Converted.hasset", { type: "Material", name: values.name, payload: result.document });
        }});
      }
    `))).toBe(true);

    await expect(host.run("convert", "convert", { source: " " })).rejects.toThrow(/required/i);
    expect(assets.has("Content/Converted.hasset")).toBe(false);
    await host.run("convert", "convert", { source: "uniform float uTime; void main() { gl_FragColor = vec4(uTime); }" });

    expect(assets.get("Content/Converted.hasset")?.payload).toMatchObject({ name: "Converted" });
    expect(assets.get("Content/Converted.hasset")?.payload.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "input.time" }),
    ]));
  });

  it("links relative imports, re-exports and require between files of one package", async () => {
    const { host, code } = fixture();
    expect(await host.activate(entry("linked", "index.ts", `
      import { label } from "./code/names";
      import type { Unused } from "@haptic/types-only";
      export { activate } from "./code/activate.js";
      export const loaded: Unused | string = label;
    `, {
      "code/names.ts": "export const label: string = 'Linked';",
      "code/activate.ts": `
        const { label } = require("./names.ts");
        import { write } from "../lib";
        export function activate(api) {
          api.registerCommand({ id: "write", title: label, execute: () => write(api) });
        }
      `,
      "lib/index.js": "exports.write = (api) => api.code.write('Code/linked.js', 'linked');",
    }))).toBe(true);

    expect(host.listCommands().map((command) => command.title)).toEqual(["Linked"]);
    await host.run("linked", "write");
    expect(code.get("Code/linked.js")).toBe("linked");
  });

  it.each([
    ["missing import", "import './other.js'; export function activate() {}"],
    ["package import", "import { x } from 'lodash'; export function activate() { return x; }"],
    ["import outside the package", "import '../other.js'; export function activate() {}"],
    ["re-export", "export { activate } from './other.js';"],
    ["require", "const other = require('./other.js'); exports.activate = other.activate;"],
    ["dynamic import", "export function activate() { return import('./other.js'); }"],
    ["syntax error", "export function activate( {"],
    ["missing activate", "export const description = 'No entry point';"],
  ])("reports %s entry failure without losing a different extension", async (_name, source) => {
    const { host, code } = fixture();
    await host.activate(entry("healthy", "healthy.js", `
      module.exports = { activate(api) {
        api.registerCommand({ id: "write", title: "Write", execute() { return api.code.write("Code/healthy.js", "ok"); } });
      }};
    `));

    expect(await host.activate(entry("broken", "broken.js", source))).toBe(false);
    expect(host.getDiagnostics()).toEqual([expect.objectContaining({ extensionId: "broken", phase: "activate" })]);
    await host.run("healthy", "write");
    expect(code.get("Code/healthy.js")).toBe("ok");
  });

  it("removes partial commands after failed activation and allows a repaired activation", async () => {
    const { host } = fixture();
    expect(await host.activate(entry("tools", "tools.js", `
      export function activate(api) {
        api.registerCommand({ id: "partial", title: "Partial", execute() {} });
        throw new Error("Could not initialize");
      }
    `))).toBe(false);
    expect(host.listCommands()).toEqual([]);
    await expect(host.run("tools", "partial")).rejects.toThrow(/unavailable/i);

    expect(await host.activate(entry("tools", "tools.js", `
      export function activate(api) {
        api.registerCommand({ id: "fixed", title: "Fixed", execute() {} });
      }
    `))).toBe(true);
    await expect(host.run("tools", "fixed")).resolves.toBeUndefined();
  });

  it("disposes a replaced extension before activating its replacement and cleans up once", async () => {
    const { host } = fixture();
    const events: string[] = [];
    vi.stubGlobal("__extensionHostEvents", events);
    await host.activate(entry("tools", "tools.js", `
      export function activate(api) {
        api.registerCommand({ id: "old", title: "Old", execute() {} });
        return () => globalThis.__extensionHostEvents.push("old disposed");
      }
    `));
    await host.activate(entry("tools", "tools.js", `
      export function activate(api) {
        globalThis.__extensionHostEvents.push("new activated");
        api.registerCommand({ id: "new", title: "New", execute() {} });
        return () => globalThis.__extensionHostEvents.push("new disposed");
      }
    `));

    await expect(host.run("tools", "old")).rejects.toThrow(/unavailable/i);
    await host.deactivate("tools");
    await host.dispose();
    expect(events).toEqual(["old disposed", "new activated", "new disposed"]);
    expect(host.listCommands()).toEqual([]);
  });

  it("rejects an in-flight command after disable before it can write project code", async () => {
    const { host, services, code } = fixture();
    const read = deferred<string>();
    const started = deferred<void>();
    let capturedApi!: EditorExtensionApi;
    vi.stubGlobal("__extensionHostCapture", (api: EditorExtensionApi) => { capturedApi = api; });
    services.code.read = () => { started.resolve(); return read.promise; };
    await host.activate(entry("slow", "slow.js", `
      export function activate(api) {
        globalThis.__extensionHostCapture(api);
        api.registerCommand({ id: "write", title: "Write", execute: async () => {
          const source = await api.code.read("Code/game.ts");
          await api.code.write("Code/game.ts", source + " stale edit");
        }});
      }
    `));

    const run = host.run("slow", "write");
    const rejected = expect(run).rejects.toThrow(/no longer active/i);
    await started.promise;
    const deactivation = host.deactivate("slow");
    await expect(capturedApi.code.write("Code/game.ts", "late write")).rejects.toThrow(/no longer active/i);
    read.resolve("changed");

    await deactivation;
    await rejected;
    expect(code.get("Code/game.ts")).toBe("export const speed = 1;");
    expect(host.listCommands()).toEqual([]);
  });

  it("drains detached API writes before disposal allows project storage to close", async () => {
    const { host, services, code } = fixture();
    const gate = deferred<void>();
    const started = deferred<void>();
    services.code.write = async (path, source) => {
      started.resolve();
      await gate.promise;
      code.set(path, source);
    };
    await host.activate(entry("writer", "writer.js", `
      export function activate(api) {
        void api.code.write('Code/pending.js', 'saved');
      }
    `));
    await started.promise;
    let closed = false;
    const closing = host.dispose().then(() => { closed = true; });
    await Promise.resolve();
    expect(closed).toBe(false);
    gate.resolve();
    await closing;
    expect(code.get("Code/pending.js")).toBe("saved");
    expect(closed).toBe(true);
  });

  it("asks for files with checked options, never waits for an open picker to dispose, and hands a stopped extension nothing", async () => {
    const { host, services } = fixture();
    const picker = deferred<{ name: string; bytes: Uint8Array }[]>();
    const asked: unknown[] = [];
    services.files = {
      open: (options) => { asked.push(options); return picker.promise; },
      save: async () => "saved",
    };
    await host.activate(entry("files", "files.js", `
      export function activate(api) {
        api.registerCommand({ id: "bad", title: "Bad", execute: () => api.files.open({ extensions: ["gpl"] }) });
        api.registerCommand({ id: "open", title: "Open", execute: () => { globalThis.__picked = api.files.open({ extensions: [".GPL", ".ase"], multiple: true }); } });
      }
    `));
    await expect(host.run("files", "bad")).rejects.toThrow('files.open extensions must be a list such as [".gpl", ".ase"].');
    vi.stubGlobal("__picked", undefined);
    await host.run("files", "open");
    const picked = (globalThis as { __picked?: Promise<unknown> }).__picked;
    await Promise.resolve();
    expect(asked).toEqual([{ extensions: [".gpl", ".ase"], multiple: true }]);
    // The person still has the picker open: disposal does not wait for them.
    await host.dispose();
    picker.resolve([{ name: "late.gpl", bytes: new Uint8Array() }]);
    await expect(picked).rejects.toThrow(/no longer active/);
  });

  it("refuses files and palettes where the editor supplies none", async () => {
    const { host } = fixture();
    await host.activate(entry("bare", "bare.js", `
      export function activate(api) {
        api.registerCommand({ id: "open", title: "Open", execute: () => api.files.open() });
        api.registerCommand({ id: "list", title: "List", execute: () => { api.palettes.list(); } });
      }
    `));
    await expect(host.run("bare", "open")).rejects.toThrow("files is not available in this editor.");
    await expect(host.run("bare", "list")).rejects.toThrow("palettes is not available in this editor.");
  });

  it("cleans up late activation without restoring commands after host disposal", async () => {
    const { host } = fixture();
    const gate = deferred<void>();
    const started = deferred<void>();
    const events: string[] = [];
    vi.stubGlobal("__extensionHostGate", gate.promise);
    vi.stubGlobal("__extensionHostStarted", started.resolve);
    vi.stubGlobal("__extensionHostEvents", events);
    const activation = host.activate(entry("slow", "slow.js", `
      export async function activate(api) {
        api.registerCommand({ id: "pending", title: "Pending", execute() {} });
        globalThis.__extensionHostStarted();
        await globalThis.__extensionHostGate;
        return () => globalThis.__extensionHostEvents.push("disposed");
      }
    `));
    await started.promise;
    expect(host.listCommands()).toEqual([]);
    await host.dispose();
    // Neither waits for the extension; what it hands back later is still cleaned up.
    expect(await activation).toBe(false);
    expect(events).toEqual([]);
    gate.resolve();
    await vi.waitFor(() => expect(events).toEqual(["disposed"]));
    expect(host.listCommands()).toEqual([]);
    await expect(host.activate(entry("later", "later.js", ""))).rejects.toThrow(/disposed/i);
  });

  it("keeps a command available for corrected input after reporting an execution error", async () => {
    const { host, code } = fixture();
    await host.activate(entry("validate", "validate.js", `
      export function activate(api) {
        api.registerCommand({ id: "save", title: "Save", fields: [{ id: "source", label: "Source", type: "text" }], execute(values) {
          if (values.source === "bad") throw new Error("Invalid source");
          return api.code.write("Code/output.js", values.source);
        }});
      }
    `));

    await expect(host.run("validate", "save", { source: "bad" })).rejects.toThrow("Invalid source");
    expect(host.getDiagnostics()).toEqual([expect.objectContaining({ extensionId: "validate", phase: "command" })]);
    await host.run("validate", "save", { source: "valid" });

    expect(code.get("Code/output.js")).toBe("valid");
    expect(host.getDiagnostics()).toEqual([]);
  });

  it("passes each command field a value of its type and returns the command's message", async () => {
    const { host } = fixture();
    const received: unknown[] = [];
    vi.stubGlobal("__extensionReceived", (values: unknown) => received.push(values));
    expect(await host.activate(entry("typed", "typed.js", `
      export function activate(api) {
        api.registerCommand({ id: "go", title: "Go", fields: [
          { id: "count", label: "Count", type: "number", integer: true, min: 1, max: 5, default: 2 },
          { id: "loud", label: "Loud", type: "toggle" },
          { id: "mode", label: "Mode", type: "choice", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
          { id: "body", label: "Body", type: "code", language: "glsl", required: true, default: "void main() {}" },
        ], execute(values) { __extensionReceived(values); return values.loud ? "Done loudly" : undefined; } });
      }
    `))).toBe(true);

    expect(await host.run("typed", "go", { count: 9.6, loud: true, mode: "b", body: "x", extra: "dropped" })).toBe("Done loudly");
    expect(await host.run("typed", "go", { count: "3", loud: "yes", mode: "c" })).toBeUndefined();
    await expect(host.run("typed", "go", { body: "  " })).rejects.toThrow("Body is required.");

    expect(received).toEqual([
      { count: 5, loud: true, mode: "b", body: "x" },
      { count: 2, loud: false, mode: "a", body: "void main() {}" },
    ]);
  });

  it("refuses a command whose fields break the schema", async () => {
    const { host } = fixture();
    expect(await host.activate(entry("malformed", "malformed.js", `
      export function activate(api) {
        api.registerCommand({ id: "go", title: "Go", fields: [{ id: "x", label: "X", type: "slider" }], execute() {} });
      }
    `))).toBe(false);
    expect(host.getDiagnostics()).toEqual([expect.objectContaining({ extensionId: "malformed", message: expect.stringContaining("Command go: Field x has an unknown type") })]);
  });

  it("gives editor code its Project Settings values and calls listeners only when they change", async () => {
    const { host } = fixture();
    const seen: unknown[] = [];
    vi.stubGlobal("__extensionSettings", (values: unknown) => seen.push(values));
    expect(await host.activate({ ...entry("configured", "configured.js", `
      export function activate(api) {
        __extensionSettings(api.settings.get());
        api.settings.onChange((values) => __extensionSettings(values));
      }
    `), settings: { region: "north" } })).toBe(true);

    host.updateSettings("configured", { region: "north" });
    host.updateSettings("configured", { region: "south" });
    await host.deactivate("configured");
    host.updateSettings("configured", { region: "east" });

    expect(seen).toEqual([{ region: "north" }, { region: "south" }]);
  });

  it("continues disposal after one extension cleanup throws", async () => {
    const { host } = fixture();
    const events: string[] = [];
    vi.stubGlobal("__extensionHostEvents", events);
    await host.activate(entry("healthy", "healthy.js", `
      export function activate() { return () => globalThis.__extensionHostEvents.push("cleaned"); }
    `));
    await host.activate(entry("broken", "broken.js", `
      export function activate(api) {
        api.registerCommand({ id: "action", title: "Action", execute() {} });
        return () => { throw new Error("Cleanup failed"); };
      }
    `));

    await host.dispose();

    expect(events).toEqual(["cleaned"]);
    expect(host.listCommands()).toEqual([]);
    expect(host.getDiagnostics()).toEqual([expect.objectContaining({ extensionId: "broken", phase: "dispose" })]);
  });

  it("offers property editors and node bodies per extension from activation until unregistered, replaced or deactivated", async () => {
    const { host } = fixture();
    const changes = vi.fn();
    host.subscribe(changes);
    vi.stubGlobal("__extensionUi", {});
    await host.activate(entry("dialogue", "index.js", `
      export function activate(api) {
        const Choices = () => null;
        const Say = () => null;
        api.ui.registerPropertyEditor("choices", Choices);
        globalThis.__extensionUi.removeSay = api.ui.registerNodeBody("say", Say);
        globalThis.__extensionUi.api = api;
        globalThis.__extensionUi.Choices = Choices;
        globalThis.__extensionUi.Say = Say;
      }
    `));
    const ui = (globalThis as unknown as { __extensionUi: Record<string, unknown> }).__extensionUi;
    const api = ui.api as EditorExtensionApi;
    expect(host.propertyEditor("dialogue", "choices")).toBe(ui.Choices);
    expect(host.nodeBody("dialogue", "say")).toBe(ui.Say);
    // Ids are scoped to the extension that registered them.
    expect(host.propertyEditor("other", "choices")).toBeUndefined();
    expect(host.propertyEditor("dialogue", "say")).toBeUndefined();
    const activated = host.uiRevision;
    expect(activated).toBeGreaterThan(0);

    const Late = () => null;
    const removeLate = api.ui.registerPropertyEditor("late", Late);
    expect(host.propertyEditor("dialogue", "late")).toBe(Late);
    expect(host.uiRevision).toBe(activated + 1);
    expect(() => api.ui.registerPropertyEditor("late", () => null)).toThrow("Duplicate property editor: late. Call the function the first registration returned to remove it first.");
    expect(() => api.ui.registerNodeBody(" ", () => null)).toThrow("ui.registerNodeBody needs a node body id: a non-empty string.");
    expect(() => api.ui.registerPropertyEditor("broken", "Choices" as never)).toThrow(`ui.registerPropertyEditor("broken") needs a React component (a function or class).`);
    removeLate();
    removeLate();
    expect(host.propertyEditor("dialogue", "late")).toBeUndefined();
    expect(host.uiRevision).toBe(activated + 2);
    (ui.removeSay as () => void)();
    expect(host.nodeBody("dialogue", "say")).toBeUndefined();

    changes.mockClear();
    await host.deactivate("dialogue");
    expect(host.propertyEditor("dialogue", "choices")).toBeUndefined();
    expect(host.uiRevision).toBe(activated + 4);
    expect(changes).toHaveBeenCalled();
    // The old API is dead, and its unregister functions do nothing.
    expect(() => api.ui.registerPropertyEditor("again", () => null)).toThrow("Extension dialogue is no longer active.");
  });

  it("offers nothing an extension registered before its activation failed", async () => {
    const { host } = fixture();
    expect(await host.activate(entry("dialogue", "index.js", `
      export function activate(api) {
        api.ui.registerPropertyEditor("choices", () => null);
        api.ui.registerPropertyEditor("choices", () => null);
      }
    `))).toBe(false);
    expect(host.propertyEditor("dialogue", "choices")).toBeUndefined();
    expect(host.getDiagnostics()).toEqual([expect.objectContaining({ extensionId: "dialogue", phase: "activate", message: expect.stringContaining("Duplicate property editor: choices") })]);
  });
});
