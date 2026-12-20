import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEmptyProject, defaultScalabilitySettings, extensionGeneratedGuid, loadExtensionGameLibraries, normalizeProjectSettings,
  type BuildPlatform, type SerializedScene,
} from "@haptic/core";
import { GAME_MANIFEST_FILE, parseGameManifest } from "@haptic/exporter";
import { createExtensionSettings, encodeAssetDocument, normalizeExtensionContributions, writeProjectExtension, type ExtensionDescriptor } from "@haptic/assets";
import { createEmptyProjectFiles } from "@haptic/assets/test-support/project-files";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { lowerMaterialDocument } from "@haptic/shader-graph";
import { ProjectService } from "./project-service";
import { trackExternalChanges } from "../testing/external-change-tracker";
import { defaultNodeRegistry } from "./graph-hydration";
import { ensureEngineExtensionStorage } from "../lib/engine-extensions";
import { DocumentService } from "./document-service";
import { scriptPaletteNodes } from "./script-palette";
import { classIdForGraphPath } from "./script-compiler";
import { acquirePlayAssetSources } from "./play-asset-sources";
import { exportProjectGameArtifact } from "./export-game-artifact";
import { buildParentClassTreeRows, parentClassPickerScope } from "../lib/content-browser-helpers";
import { classParentLookup } from "../lib/class-asset-lookup";
import { isNewClassParentAllowed } from "../lib/create-project-asset";
import { collectClassHeaderGraphs, collectGraphTypeAssets, withEngineClassGraphs } from "../lib/logic-graph-document";
import { contentBrowserRoots } from "../lib/plugin-ui";

/** Play in the web editor. */
const WEB_PLAY = { platform: "web", editor: true } as const;
const GLSL_TO_MATERIAL = "a1e00000-0000-4000-8000-000000000001";
const DISCORD_RICH_PRESENCE = "a1e00000-0000-4000-8000-000000000002";

async function setup() {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Extensions");
  const service = new ProjectService(storage);
  service.setEngineExtensionStorage(await ensureEngineExtensionStorage());
  await service.loadCurrentProject();
  // This computer trusts the test project.
  await service.extensions.refresh(undefined, true);
  const entries = service.extensions.getSnapshot().entries;
  return {
    storage,
    service,
    bundled: entries.find((entry) => entry.extensionGuid === GLSL_TO_MATERIAL)!,
    discord: entries.find((entry) => entry.extensionGuid === DISCORD_RICH_PRESENCE)!,
  };
}

async function enable(service: ProjectService, entry: ExtensionDescriptor) {
  await service.extensions.refresh({ [entry.extensionGuid]: { enabled: true } });
}

describe("Editor Extensions in a project", () => {
  it("rejects overlapping asset creates instead of overwriting the first result and releases failed reservations", async () => {
    const { service, storage } = await setup();
    const entry = await writeProjectExtension(storage, "writer", createExtensionSettings("Writer"), `
      export function activate(api) {
        api.registerCommand({ id: "write", title: "Write", async execute() {
          const first = await api.materials.convertGlsl("void main() { gl_FragColor = vec4(0.25); }");
          const second = await api.materials.convertGlsl("void main() { gl_FragColor = vec4(0.75); }");
          if (!first.ok || !second.ok) throw new Error("Fixture conversion failed");
          const document = { type: "Material", name: "Shared", payload: first.document };
          const results = await Promise.allSettled([
            api.assets.create("assets/Shared.material.hasset", document),
            api.assets.create("assets/Shared.material.hasset", { ...document, payload: second.document }),
          ]);
          await api.code.write("code/results.js", JSON.stringify(results.map((result) => result.status)));
          await api.assets.create("assets/Retry.material.hasset", { ...document, type: "Unsupported" }).catch(() => {});
          await api.assets.create("assets/Retry.material.hasset", document);
        } });
      }
    `);
    await enable(service, entry);
    await service.extensions.run(entry.extensionGuid, "write", {});

    expect(JSON.parse(await storage.readText("code/results.js"))).toEqual(["fulfilled", "rejected"]);
    const material = await service.loadDocument("material", "assets/Shared.material.hasset") as unknown as Parameters<typeof lowerMaterialDocument>[0];
    expect(material.nodes.find((node) => node.type === "const.float")?.properties.value).toEqual([0.25]);
    expect(service.registry?.getByPath("assets/Retry.material.hasset")?.header.type).toBe("Material");
    await service.closeProject();
  });

  it("runs the bundled converter into an indexed, persisted native Material and keeps output after disabling", async () => {
    const { service, storage, bundled } = await setup();
    expect(service.extensions.getSnapshot().commands).toEqual([]);
    await enable(service, bundled);
    await service.extensions.run(bundled.extensionGuid, "glsl-to-material", {
      name: "Converted", source: "void main() { gl_FragColor = vec4(0.25, 0.5, 0.75, 1.0); }",
    });
    const material = await service.loadDocument("material", "assets/Converted.material.hasset");
    const graph = material as unknown as Parameters<typeof lowerMaterialDocument>[0];
    expect(graph.nodes.some((node) => node.type === "custom.glsl")).toBe(false);
    expect(lowerMaterialDocument(graph).ok).toBe(true);
    expect(service.registry?.getByPath("assets/Converted.material.hasset")?.header.type).toBe("Material");
    await service.extensions.refresh({ [bundled.extensionGuid]: { enabled: false } });
    expect(service.extensions.getSnapshot().commands).toEqual([]);
    expect(await storage.exists("assets/Converted.material.hasset")).toBe(true);
    await expect(service.extensions.run(bundled.extensionGuid, "glsl-to-material", {})).rejects.toThrow(/unavailable/);
    await service.closeProject();
  });

  it("reports failed conversions without creating assets and allows corrected input without overwriting output", async () => {
    const { service, storage, bundled } = await setup();
    await enable(service, bundled);
    await expect(service.extensions.run(bundled.extensionGuid, "glsl-to-material", {
      name: "Result", source: "void main() { for (;;) {} }",
    })).rejects.toThrow();
    expect(await storage.exists("assets/Result.material.hasset")).toBe(false);
    await service.extensions.run(bundled.extensionGuid, "glsl-to-material", {
      name: "Result", source: "void main() { gl_FragColor = vec4(1.0); }",
    });
    const original = await storage.readBinary("assets/Result.material.hasset");
    await expect(service.extensions.run(bundled.extensionGuid, "glsl-to-material", {
      name: "Result", source: "void main() { gl_FragColor = vec4(0.0); }",
    })).rejects.toThrow(/already exists/);
    expect(await storage.readBinary("assets/Result.material.hasset")).toEqual(original);
    await service.closeProject();
  });

  it("persists TS/JS project code through the API and blocks engine paths and open-asset overwrites", async () => {
    const { service, storage } = await setup();
    const entry = await writeProjectExtension(storage, "writer", createExtensionSettings("Writer"), `
      export function activate(api) {
        api.registerCommand({ id: 'write', title: 'Write', fields: [{ id: 'path', label: 'Path', type: 'text' }], execute: async (values) => {
          await api.code.write(values.path, 'export const amount: number = 2;');
        }});
        api.registerCommand({ id: 'update', title: 'Update', execute: async () => {
          const asset = await api.assets.read('assets/main.scene.hasset');
          await api.assets.update('assets/main.scene.hasset', asset);
        }});
      }
    `);
    await enable(service, entry);
    await service.extensions.run(entry.extensionGuid, "write", { path: "code/amount.ts" });
    expect(await storage.readText("code/amount.ts")).toBe("export const amount: number = 2;");
    await expect(service.extensions.run(entry.extensionGuid, "write", { path: "../packages/render/engine.ts" })).rejects.toThrow(/project code/);
    service.extensions.setAssetWriteGuard(() => { throw new Error("Close the open asset first."); });
    await expect(service.extensions.run(entry.extensionGuid, "update", {})).rejects.toThrow(/Close/);
    await service.closeProject();
    expect(service.extensions.getSnapshot().commands).toEqual([]);
  });

  it("copies engine defaults into a new template project and persists independent project enablement", async () => {
    const storage = new MemoryStorageAdapter("documents");
    const service = new ProjectService(storage);
    service.setEngineExtensionStorage(await ensureEngineExtensionStorage());
    await service.createFromTemplate({ name: "From Template", templateFiles: createEmptyProjectFiles({ guid: "template", name: "Template" }) });
    await service.extensions.refresh();
    const entries = service.extensions.getSnapshot().entries;
    const entry = entries.find((candidate) => candidate.extensionGuid === GLSL_TO_MATERIAL)!;
    const discord = entries.find((candidate) => candidate.extensionGuid === DISCORD_RICH_PRESENCE)!;
    expect([entry.source, discord.source]).toEqual(["project", "project"]);
    expect(await storage.exists(`${entry.folderPath}/index.js`)).toBe(true);
    expect([await storage.exists(`${discord.folderPath}/index.ts`), await storage.exists(`${discord.folderPath}/game.ts`)]).toEqual([true, true]);
    const settings = normalizeProjectSettings({ ...createEmptyProject("Example").settings, extensionOverrides: { [entry.extensionGuid]: { enabled: true } } });
    expect(settings.extensionOverrides[entry.extensionGuid]?.enabled).toBe(true);
    expect(settings.pluginOverrides).toEqual({});
    await service.closeProject();
  });

  it("mounts a gameplay extension's assets for the project and export, keeps them across a rescan and unmounts them when disabled", async () => {
    const { service, storage } = await setup();
    const entry = await writeProjectExtension(storage, "weather", { ...createExtensionSettings("Weather", "weather"), editorOnly: false }, "export function activate() {}");
    await storage.writeText("extensions/weather/game.ts", "export const ready = true;");
    await storage.writeBinary("extensions/weather/assets/Rain.material.hasset", await encodeAssetDocument({ type: "Material", name: "Rain", guid: "rain", version: 1, payload: {} }));
    let changes = 0;
    service.onRegistryChange(() => { changes += 1; });

    await enable(service, entry);

    expect(changes).toBeGreaterThan(0);
    expect(service.registry?.getByGuid("rain")?.rootId).toBe("extension:weather");
    expect((await service.listExportAssets(new Set())).some((asset) => asset.header.guid === "rain")).toBe(true);
    await service.remountRegistry();
    expect(service.registry?.getByGuid("rain")?.path).toBe("extensions/weather/assets/Rain.material.hasset");

    await service.extensions.refresh({ weather: { enabled: false } });

    expect(service.registry?.getRoot("extension:weather")).toBeUndefined();
    expect(service.registry?.getByGuid("rain")).toBeUndefined();
    await service.closeProject();
  });

  it("authors an enabled extension's asset type from its code, keeps its type and name on save, records its asset references and links it into the game library", async () => {
    const { service, storage } = await setup();
    const contributes = normalizeExtensionContributions({ assetTypes: [{ id: "preset", title: "Weather Preset", editorOnly: false,
      sections: [{ id: "sky", title: "Sky", fields: [
        { id: "rain", label: "Rain", type: "number", default: 1, max: 10 },
        { id: "sky", label: "Sky", type: "asset", assetTypes: ["Texture"] },
        { id: "sounds", label: "Sounds", type: "list", item: { type: "asset" } },
      ] }] }] });
    const entry = await writeProjectExtension(storage, "weather", { ...createExtensionSettings("Weather", "weather"), editorOnly: false, contributes }, `
      export function activate(api) {
        api.registerCommand({ id: "make", title: "Make", async execute() {
          await api.assets.create("assets/Rain.hasset", { type: "extension.weather.preset", name: "Rain", payload: { rain: 50, stray: true } });
          const refused = await api.assets.create("assets/Other.hasset", { type: "extension.other.preset", name: "Other", payload: {} }).then(() => "created", (error) => error.message);
          return refused;
        } });
      }
    `);
    await storage.writeText("extensions/weather/game.ts", "export const ready = true;");
    await enable(service, entry);

    expect(await service.extensions.run(entry.extensionGuid, "make", {})).toBe("Extension cannot author this asset type: extension.other.preset");
    const rain = service.registry?.getByPath("assets/Rain.hasset");
    expect(rain?.header.type).toBe("extension.weather.preset");
    expect(await service.loadDocument("extension-asset", "assets/Rain.hasset")).toEqual({ rain: 10, sky: null, sounds: [] });

    const values = { rain: 4, sky: "tex-clouds", sounds: ["snd-rain", null, "tex-clouds"] };
    await service.saveDocument("extension-asset", "assets/Rain.hasset", values);
    const saved = service.registry?.getByPath("assets/Rain.hasset");
    expect([saved?.header.type, saved?.header.name]).toEqual(["extension.weather.preset", "Rain"]);
    // Show References and delete guards read the asset fields' guids from the header.
    expect(saved?.header.dependencies).toEqual(["tex-clouds", "snd-rain"]);
    const [library] = await service.extensions.gameLibraries(WEB_PLAY);
    expect(library!.assets).toEqual([{ guid: rain!.header.guid, name: "Rain", type: "preset", values }]);
    await service.closeProject();
  });

  it("adds an enabled gameplay extension's graph nodes to the editor's node registry and removes them when disabled", async () => {
    const { service, storage } = await setup();
    const contributes = normalizeExtensionContributions({ nodes: [{ id: "ping", title: "Ping", call: "ping", outputs: [{ id: "ok", name: "OK", type: "bool" }] }] });
    const entry = await writeProjectExtension(storage, "pinger", { ...createExtensionSettings("Pinger", "pinger"), contributes }, "export function activate() {}");

    await enable(service, entry);
    expect(defaultNodeRegistry().get("extension.pinger.ping")).toBeUndefined();
    expect(service.extensions.getSnapshot().diagnostics).toContain("\"Pinger\" is Editor Only, so its graph nodes do not appear. Turn off its Editor Only to use them.");

    await service.extensions.save("pinger", { ...service.extensions.getSnapshot().entries.find((value) => value.extensionGuid === "pinger")!.settings, editorOnly: false },
      { write: [{ path: "game.ts", source: "export const ping = () => true;" }], remove: [] });
    expect(defaultNodeRegistry().get("extension.pinger.ping")?.title).toBe("Ping");

    await service.extensions.refresh({ pinger: { enabled: false } });
    expect(defaultNodeRegistry().get("extension.pinger.ping")).toBeUndefined();
    await service.closeProject();
  });
});

describe("Extension classes and enums", () => {
  const MOOD = extensionGeneratedGuid("talk", "enum", "mood");
  const TALKER = extensionGeneratedGuid("talk", "class", "Talker");
  const manifest = {
    assetTypes: [{ id: "line", title: "Line", editorOnly: false, sections: [{ id: "main", title: "Main", fields: [{ id: "text", label: "Text", type: "text" }] }] }],
    enums: [{ id: "mood", displayName: "Mood", members: [{ name: "Calm" }, { name: "Angry" }] }],
    classes: [{
      id: "Talker", displayName: "Talker",
      properties: [
        { id: "script", displayName: "Script", type: "asset", assetType: "line", required: true },
        { id: "mood", displayName: "Current Mood", type: "enum", enum: "mood" },
      ],
      events: [{ id: "onSaid", displayName: "On Said", pins: [{ id: "text", name: "Text", type: "string" }] }],
      functions: [{ id: "say", displayName: "Say", call: "say", inputs: [{ id: "text", name: "Text", type: "string" }] }],
    }],
  };
  const GAME = "export function say(self, text) { return text; }";

  async function talkProject(contributes: Record<string, unknown> = manifest) {
    const { service, storage } = await setup();
    const entry = await writeProjectExtension(storage, "talk", {
      ...createExtensionSettings("Talk", "talk"), editorOnly: false, libraryName: "talk", contributes: normalizeExtensionContributions(contributes),
    }, "export function activate() {}");
    await storage.writeText("extensions/talk/game.ts", GAME);
    await enable(service, entry);
    return { service, storage, entry };
  }

  function classGraphs(service: ProjectService) {
    const assets = service.registry!.list();
    return {
      parentOf: classParentLookup(assets),
      otherClassGraphs: withEngineClassGraphs(collectClassHeaderGraphs({ assets, classIdForPath: classIdForGraphPath })),
    };
  }

  it("mount an enabled extension's classes and enums as read-only generated assets the Content Browser never lists, and unmount them when disabled", async () => {
    const { service } = await talkProject();
    const registry = service.registry!;
    expect(registry.getRoot("extension-generated:talk")).toMatchObject({ kind: "extension", readOnly: true, pathPrefix: "extension-generated/talk" });
    expect(registry.getByGuid(TALKER)).toMatchObject({ rootId: "extension-generated:talk", path: "extension-generated/talk/Talker.class.hasset" });
    expect(registry.getByGuid(MOOD)?.path).toBe("extension-generated/talk/mood.hasset");
    // Read through the root's own storage, as any reader of a registry asset does.
    expect((await registry.readAssetDocument(MOOD)).payload).toMatchObject({ members: [{ name: "Calm", value: 0 }, { name: "Angry", value: 1 }] });
    expect(await service.loadDocument("graph", "extension-generated/talk/Talker.class.hasset")).toMatchObject({
      members: expect.arrayContaining([expect.objectContaining({ kind: "dispatcher", name: "On Said", external: true })]),
    });
    const [library] = await service.extensions.gameLibraries(WEB_PLAY);
    expect(library!.classes).toEqual([{ id: "Talker", displayName: "Talker",
      properties: [
        { id: "script", variable: "Script", displayName: "Script", required: true },
        { id: "mood", variable: "Current Mood", displayName: "Current Mood", required: false },
      ],
      events: [{ id: "onSaid", dispatcher: "On_Said", pins: ["text"] }],
    }]);

    // The Content Browser lists only `extension:<guid>` roots, so the generated root never shows.
    const roots = contentBrowserRoots({ showPluginContent: true, plugins: [], extensions: [{
      extensionGuid: "talk", displayName: "Talk", contentPath: "extensions/talk/assets", source: "project", appearInContentBrowser: true,
    }] });
    expect(roots.map((root) => root.id)).not.toContain("extension-generated:talk");

    await expect(new DocumentService().openDocument(service, { kind: "graph", path: "extension-generated/talk/Talker.class.hasset", label: "Talker" }))
      .rejects.toThrow("Talker is declared by an extension and has no graph to edit.");
    await expect(service.saveDocument("enum", "extension-generated/talk/mood.hasset", { kind: "enum", guid: MOOD, name: "Mood", members: [] }))
      .rejects.toThrow("Extension classes and enums are read-only.");
    await service.remountRegistry();
    expect(service.registry?.getByGuid(TALKER)?.rootId).toBe("extension-generated:talk");

    await service.extensions.refresh({ talk: { enabled: false } });
    expect(service.registry?.getRoot("extension-generated:talk")).toBeUndefined();
    expect(service.registry?.getByGuid(TALKER)).toBeUndefined();
    await service.closeProject();
  });

  it("remount the generated assets when the manifest's classes or enums change, and drop the root once it declares none", async () => {
    const { service } = await talkProject();
    const settings = () => service.extensions.getSnapshot().entries.find((value) => value.extensionGuid === "talk")!.settings;
    const save = (contributes: Record<string, unknown>) =>
      service.extensions.save("talk", { ...settings(), contributes: normalizeExtensionContributions(contributes) }, { write: [], remove: [] });

    await save({ ...manifest, enums: [{ id: "mood", displayName: "Mood", members: [{ name: "Calm" }, { name: "Angry" }, { name: "Sad" }] }] });
    expect(service.registry?.getByGuid(MOOD)?.header.payload).toMatchObject({ members: [{ name: "Calm" }, { name: "Angry" }, { name: "Sad" }] });
    expect(defaultNodeRegistry().get("extension.talk.Talker.say")).toBeDefined();

    await save({ ...manifest, classes: [{ ...manifest.classes[0], id: "Speaker" }] });
    expect(service.registry?.getByGuid(TALKER)).toBeUndefined();
    expect(service.registry?.getByGuid(extensionGeneratedGuid("talk", "class", "Speaker"))?.path).toBe("extension-generated/talk/Speaker.class.hasset");
    expect(defaultNodeRegistry().get("extension.talk.Talker.say")).toBeUndefined();
    expect(defaultNodeRegistry().get("extension.talk.Speaker.say")).toBeDefined();

    await save({});
    expect(service.registry?.getRoot("extension-generated:talk")).toBeUndefined();
    await service.closeProject();
  });

  it("take enabling and disabling a gameplay extension, and its generated assets, as no change outside the editor", async () => {
    const { service, storage } = await setup();
    const classes = Array.from({ length: 8 }, (_, index) => ({ id: `Talker${index}`, displayName: `Talker ${index}` }));
    await writeProjectExtension(storage, "talk", {
      ...createExtensionSettings("Talk", "talk"), editorOnly: false, libraryName: "talk", contributes: normalizeExtensionContributions({ classes }),
    }, "export function activate() {}");
    await storage.writeText("extensions/talk/game.ts", GAME);
    for (let index = 0; index < 8; index += 1) {
      await storage.writeBinary(`extensions/talk/assets/Rain${index}.material.hasset`, await encodeAssetDocument({ type: "Material", name: `Rain${index}`, guid: `rain-${index}`, version: 1, payload: {} }));
    }
    const rescan = trackExternalChanges(service);

    await service.extensions.refresh({ talk: { enabled: true } });
    expect(service.registry!.list({ rootId: "extension-generated:talk" })).toHaveLength(8);
    expect(service.registry!.list({ rootId: "extension:talk" })).toHaveLength(8);
    expect(await rescan()).toBe("none");
    // Each rescan generates the extension's Classes again.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await rescan()).toBe("none");
    await service.extensions.refresh({ talk: { enabled: false } });
    expect(await rescan()).toBe("none");
    await service.closeProject();
  });

  it("report an Editor Only package's classes, an engine class name and a class id another Class uses", async () => {
    const { service, storage } = await talkProject({ ...manifest, classes: [manifest.classes[0], { id: "Actor", displayName: "Actor" }] });
    await storage.writeBinary("assets/Talker.class.hasset", await encodeAssetDocument(
      { type: "Class", name: "Talker", guid: "own-talker", version: 1, payload: { nodes: [], edges: [] } }, { parentClass: "Actor" }));
    await service.remountRegistry();
    await service.extensions.refresh();
    const diagnostics = service.extensions.getSnapshot().diagnostics;
    expect(diagnostics).toContain("\"Talk\" declares class \"Actor\" with an engine class name, so it is not generated. Choose another id for it.");
    expect(diagnostics).toContain("\"Talk\" declares class \"Talker\", which assets/Talker.class.hasset also uses. Rename one of them.");
    // A class using an engine name is never generated.
    expect(service.registry?.getByGuid(extensionGeneratedGuid("talk", "class", "Actor"))).toBeUndefined();

    const settings = service.extensions.getSnapshot().entries.find((value) => value.extensionGuid === "talk")!.settings;
    await service.extensions.save("talk", { ...settings, editorOnly: true }, { write: [], remove: [] });
    expect(service.extensions.getSnapshot().diagnostics).toContain("\"Talk\" is Editor Only, so its classes and enums do not appear. Turn off its Editor Only to use them.");
    expect(service.registry?.getRoot("extension-generated:talk")).toBeUndefined();
    await service.closeProject();
  });

  it("let a project Class extend the extension class: Object's child in New Class, Bind but never Call its events, its members on a Target, its enum in pickers", async () => {
    const { service } = await talkProject();
    const assets = service.registry!.list();
    // The New Class parent picker's tree.
    const talker = buildParentClassTreeRows(assets, parentClassPickerScope("Class")).find((row) => row.id === "Talker");
    expect(talker).toMatchObject({ parentClassId: "Object", group: "Project", selectable: true });
    expect(isNewClassParentAllowed("Talker", assets)).toBe(true);

    const { parentOf, otherClassGraphs } = classGraphs(service);
    const child = scriptPaletteNodes(defaultNodeRegistry(), {
      classId: "Chatter", parentClass: "Talker", graph: { nodes: [], edges: [] }, otherClassGraphs, parentOf: (id) => id === "Chatter" ? "Talker" : parentOf(id),
    });
    const titles = child.filter((row) => !row.outOfContext).map((row) => row.title);
    expect(titles).toEqual(expect.arrayContaining([
      "Bind Event To On Said", "Unbind Event From On Said", "Unbind All Events From On Said", "Assign On Said", "Get Current Mood", "Set Current Mood",
    ]));
    expect(titles).not.toContain("Call On Said");
    // The class functions' internal nodes never appear in Add Node.
    expect(child.some((row) => row.id.startsWith("extension.talk.") || row.nodeType?.startsWith("extension.talk."))).toBe(false);

    // Another Class holding a reference reaches its members through a Target pin.
    const holder = scriptPaletteNodes(defaultNodeRegistry(), {
      classId: "Stage", parentClass: "Actor", graph: { nodes: [], edges: [], members: [{ id: "talker", kind: "variable", name: "Talker", typeId: "object", typeClassId: "Talker" }] },
      otherClassGraphs, parentOf: (id) => id === "Stage" ? "Actor" : parentOf(id),
    });
    const say = holder.find((row) => row.title === "Say" && row.defaultData?.classId === "Talker");
    expect(say?.pins?.some((pin) => pin.id === "target")).toBe(true);
    const bind = holder.find((row) => row.title === "Bind Event To On Said");
    expect(bind?.defaultData).toMatchObject({ classId: "Talker", implicitSelf: false });
    expect(holder.some((row) => row.title === "Call On Said")).toBe(false);

    const types = collectGraphTypeAssets({ assets, openDocuments: [] });
    expect(types.enums.find((entry) => entry.guid === MOOD)).toMatchObject({ name: "Mood", members: [{ name: "Calm" }, { name: "Angry" }] });
    const enumRows = scriptPaletteNodes(defaultNodeRegistry(), { classId: "Stage", graph: { nodes: [], edges: [] }, enums: types.enums });
    expect(enumRows.find((row) => row.title === "Switch On Mood")?.defaultData).toMatchObject({ enumGuid: MOOD });
    await service.closeProject();
  });

  it("collects the generated Class and Enum from their in-memory root for Play and for an exported game", async () => {
    const { service, storage } = await talkProject();
    const loaded = (await service.loadCurrentProject()).document;
    // Packaging enables what the project's own settings enable.
    const project = { ...loaded, settings: { ...loaded.settings, extensionOverrides: { talk: { enabled: true } } } };
    await service.extensions.refresh(undefined, true);
    // A Chatter extends Talker; a placed Stage actor holds a Talker, which holds a Mood.
    await service.saveDocument("graph", "assets/Chatter.class.hasset", { nodes: [], edges: [] }, { parentClass: "Talker" });
    await service.saveDocument("graph", "assets/Stage.class.hasset", {
      nodes: [], edges: [], members: [{ id: "talker", kind: "variable", name: "Talker", typeId: "object", typeClassId: "Talker" }],
    }, { parentClass: "Actor" });
    const scenePath = project.scenes[0]!;
    const scene = await service.loadDocument("scene", scenePath) as SerializedScene;
    await service.saveDocument("scene", scenePath, { ...scene, actors: [...scene.actors, {
      id: "stage", name: "Stage", classId: "Stage", parentId: null, folderId: null, visible: true, locked: false,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [],
    }] });
    void storage;

    const registry = service.registry!;
    const chatter = registry.getByPath("assets/Chatter.class.hasset")!.header.guid;
    const prepared = await acquirePlayAssetSources({
      registry, project, createScope: (owner) => service.createAssetLoadScope(owner), compile: async () => ({ bundles: [], diagnostics: [] }),
    }, [chatter], { consumer: "Chatter", signal: new AbortController().signal });
    try {
      expect([...prepared.required]).toEqual(expect.arrayContaining([TALKER, MOOD]));
    } finally {
      prepared.release();
    }

    const trusted = Object.create(service, {
      extensions: { value: Object.create(service.extensions, { assertTrustGatedNodesAllowed: { value: () => {} } }) },
    }) as ProjectService;
    const exported = await exportProjectGameArtifact(trusted, project, {
      platform: "web", previewBuild: true, scalability: defaultScalabilitySettings(),
      playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")], ["player.js", new TextEncoder().encode("")]]),
    });
    if (!exported.ok) throw new Error(exported.error);
    const shipped = exported.value.manifest.assets;
    expect(shipped.map((entry) => entry.guid)).toEqual(expect.arrayContaining([TALKER, MOOD]));
    expect(shipped.find((entry) => entry.type === "CompiledScript" && entry.classId === "Talker")).toBeDefined();
    expect(parseGameManifest(new TextDecoder().decode(exported.value.files.get(GAME_MANIFEST_FILE))).extensionLibraries?.[0]?.classes)
      .toEqual([expect.objectContaining({ id: "Talker" })]);
    await service.closeProject();
  }, 120_000);
});

describe("Discord Rich Presence", () => {
  const APPLICATION_ID = "123456789012345678";
  type Presence = Record<"start" | "update" | "clear", (...args: unknown[]) => Promise<Record<string, unknown>>>;
  afterEach(() => vi.unstubAllGlobals());

  async function presenceFor(target: { platform: BuildPlatform; editor: boolean }, applicationId = APPLICATION_ID) {
    const { service, discord } = await setup();
    await enable(service, discord);
    const [library] = await service.extensions.gameLibraries(target, { [discord.extensionGuid]: { enabled: true } }, { [discord.extensionGuid]: { applicationId } });
    return { service, library: library!, presence: loadExtensionGameLibraries([library!]).discordRichPresence as unknown as Presence };
  }

  it("is a disabled, experimental gameplay extension with a Discord settings category and three Game Instance nodes", async () => {
    const { service, discord } = await setup();
    expect(discord.settings).toMatchObject({
      displayName: "Discord Rich Presence", iconKey: "Discord", experimental: true, enabledByDefault: false, editorOnly: false, libraryName: "discordRichPresence",
    });
    expect(discord.settings.contributes.settings?.title).toBe("Discord");
    expect(discord.settings.contributes.settings?.sections.flatMap((section) => section.fields.map((field) => field.id))).toEqual(["applicationId"]);
    await enable(service, discord);
    const nodes = ["start", "update", "clear"].map((id) => defaultNodeRegistry().get(`extension.${DISCORD_RICH_PRESENCE}.${id}`));
    expect(nodes.map((node) => node?.title)).toEqual(["Start Discord Rich Presence", "Update Discord Rich Presence", "Clear Discord Rich Presence"]);
    expect(nodes.map((node) => node?.hosts)).toEqual([["GameInstance"], ["GameInstance"], ["GameInstance"]]);
    await service.closeProject();
  });

  it.each([
    [{ platform: "web", editor: true }],
    [{ platform: "android", editor: false }],
  ] as const)("leaves the Discord code out for %j, so its nodes report why they did nothing", async (target) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { service, library, presence } = await presenceFor(target);
    expect(library.bundle.modules.map((module) => module.code).join("\n")).not.toContain("discord-presence");
    const unavailable = "Discord Rich Presence works only in desktop games and Play in the desktop editor.";
    expect(await presence.start()).toEqual({ connected: false, error: unavailable });
    expect(await presence.update("Harbour Run", "", "", "", "", "", true, 0, 0)).toEqual({ updated: false, error: unavailable });
    expect(await presence.clear()).toEqual({ cleared: false, error: unavailable });
    expect(fetch).not.toHaveBeenCalled();
    await service.closeProject();
  });

  it("sends the presence to the desktop app on the game's own origin in desktop Play", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("location", { origin: "app://babylonslate" });
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const { service, presence } = await presenceFor({ platform: "windows", editor: true });

    expect(await presence.start()).toEqual({ connected: true, error: "" });
    expect(await presence.update("Harbour Run", "Lap 2", "map", "Docks", "", "", true, 2, 4)).toEqual({ updated: true, error: "" });
    expect(await presence.clear()).toEqual({ cleared: true, error: "" });

    const calls = fetch.mock.calls as unknown as [URL, RequestInit][];
    expect(calls.map(([url]) => url.href)).toEqual(Array(3).fill("app://babylonslate/.haptic/discord-presence"));
    expect(calls.map(([, init]) => [init.method, (init.headers as Record<string, string>)["Content-Type"]])).toEqual(Array(3).fill(["POST", "application/json"]));
    expect(calls.map(([, init]) => JSON.parse(init.body as string))).toEqual([
      { applicationId: APPLICATION_ID, activity: null },
      { applicationId: APPLICATION_ID, activity: {
        details: "Harbour Run", state: "Lap 2", largeImage: "map", largeText: "Docks", smallImage: "", smallText: "", startTimestamp: 1_700_000_000_000, partySize: 2, partyMax: 4,
      } },
      { applicationId: APPLICATION_ID, activity: null },
    ]);
    await service.closeProject();
  });

  it("reports the desktop app's refusal and a missing Application ID", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "Discord is not running on this computer." }), { status: 503 })));
    vi.stubGlobal("location", { origin: "app://game" });
    const running = await presenceFor({ platform: "linux", editor: false });
    expect(await running.presence.start()).toEqual({ connected: false, error: "Discord is not running on this computer." });
    await running.service.closeProject();

    const unset = await presenceFor({ platform: "windows", editor: false }, "");
    expect(await unset.presence.start()).toEqual({ connected: false, error: "Set the Application ID in Project Settings > Discord." });
    await unset.service.closeProject();
  });
});
