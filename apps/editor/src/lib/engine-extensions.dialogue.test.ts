import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compileExtensionGraph, decodeExtensionSettings, normalizeExtensionGraphDocument, readExtensionCodeFiles,
  type ExtensionDescriptor,
} from "@haptic/assets";
import { EXTENSION_GRAPH_PAYLOAD_KEY, loadExtensionGameLibraries, platformSymbols, type ExtensionLibraryAsset } from "@haptic/core";
import { EditorExtensionHost, type EditorExtensionServices } from "./editor-extension-host";
import { ensureEngineExtensionStorage } from "./engine-extensions";
import { extensionAssetTypes, resolveExtensionAssetPayload } from "./extension-asset-types";
import { linkExtensionModules } from "./extension-modules";

const GUID = "a1e00000-0000-4000-8000-000000000003";
const SPEAKER_TYPE = `extension.${GUID}.speaker`;
const DIALOGUE_TYPE = `extension.${GUID}.dialogue.graph`;

/** The bundled Dialogue package as the Engine library serves it: manifest, descriptor and every code file. */
async function bundledDialogue() {
  const storage = await ensureEngineExtensionStorage();
  const settings = decodeExtensionSettings(await storage.readBinary("dialogue/extension.json"));
  const files = await readExtensionCodeFiles(storage, "dialogue");
  const descriptor: ExtensionDescriptor = {
    extensionGuid: settings.extensionGuid, folderName: "dialogue", folderPath: "dialogue", settingsPath: "dialogue/extension.json",
    contentPath: "dialogue/assets", source: "engine", readOnly: true, settings,
  };
  return { settings, files, descriptor };
}

interface Created {
  path: string;
  guid: string;
  type: string;
  name: string;
  payload: Record<string, unknown>;
}

/**
 * Runs the bundled Create Sample Dialogue command in a real extension host, with an asset service that stores what it
 * creates as ProjectService does: the payload resolved against its extension asset type.
 */
async function createSample(context: Record<string, unknown> = {}) {
  const { files, descriptor } = await bundledDialogue();
  const types = extensionAssetTypes([descriptor]);
  const created: Created[] = [];
  const services = {
    assets: {
      list: async () => created.map(({ path, guid, type, name }) => ({ path, guid, type, name })),
      read: async (path: string) => ({ payload: created.find((asset) => asset.path === path)!.payload }),
      create: async (path: string, document: { type: string; name: string; payload: unknown }) => {
        const type = types.find((entry) => entry.type === document.type);
        if (!type) throw new Error(`Unknown type ${document.type}`);
        created.push({
          path, guid: `guid-${created.length + 1}`, type: document.type, name: document.name,
          payload: resolveExtensionAssetPayload(type, document.payload as Record<string, unknown>),
        });
      },
    },
  } as unknown as EditorExtensionServices;
  const host = new EditorExtensionHost(services);
  expect(await host.activate({ id: GUID, entry: descriptor.settings.entryPoint, files })).toBe(true);
  expect(host.getDiagnostics()).toEqual([]);
  const message = await host.run(GUID, "create-sample", {}, context);
  return { host, created, message, types };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Bundled Dialogue extension", () => {
  it("is an Experimental gameplay extension, off by default, declaring its asset, graph and Class node contributions", async () => {
    const { settings, files } = await bundledDialogue();
    expect(settings).toMatchObject({
      displayName: "Dialogue", experimental: true, enabledByDefault: false, editorOnly: false, libraryName: "dialogue",
    });
    expect(files.map((file) => file.path)).toEqual(["code/editors.tsx", "game.ts", "index.ts"]);
    const { contributes } = settings;
    expect(contributes.assetTypes?.map((type) => [type.id, type.graph ?? null, type.editorOnly]))
      .toEqual([["speaker", null, false], ["dialogue", "dialogue", false]]);
    expect(contributes.graphTypes?.[0]?.nodes.map((node) => node.id)).toEqual(["start", "say", "choice", "setFlag", "branchOnFlag", "end"]);
    expect(contributes.nodes?.map((node) => [node.title, node.call, node.latent])).toEqual([["Start Dialogue", "startDialogue", true]]);
  });

  it("registers the Choices editor and the Say body from its .tsx file", async () => {
    const { host } = await createSample();
    expect(typeof host.propertyEditor(GUID, "choices")).toBe("function");
    expect(typeof host.nodeBody(GUID, "say")).toBe("function");
    await host.dispose();
  }, 30_000);

  it("creates the sample in the Content Browser folder shown, beside a Speaker it names", async () => {
    const { host, created, message } = await createSample({ folder: "assets/Story" });
    expect(created.map(({ path, type }) => [path, type])).toEqual([
      ["assets/Story/Guide.hasset", SPEAKER_TYPE],
      ["assets/Story/Sample Dialogue.hasset", DIALOGUE_TYPE],
    ]);
    expect(message).toBe("Created the Speaker Guide and the Dialogue Sample Dialogue in assets/Story.");
    // A second run never overwrites the first sample.
    expect(await host.run(GUID, "create-sample", {}, { folder: "assets/Story" }))
      .toBe("Created the Speaker Guide 2 and the Dialogue Sample Dialogue 2 in assets/Story.");
    await host.dispose();
  }, 30_000);

  it("plays the sample through the real compiler and game library, following the choice the player picks", async () => {
    const { host, created, types } = await createSample();
    await host.dispose();
    const dialogueType = types.find((type) => type.type === DIALOGUE_TYPE)!;
    const [speaker, sample] = created as [Created, Created];
    const graph = normalizeExtensionGraphDocument(sample.payload[EXTENSION_GRAPH_PAYLOAD_KEY], dialogueType.graph!);
    const compiled = compileExtensionGraph(graph, dialogueType.graph!, { guid: sample.guid, name: sample.name });
    expect(compiled.diagnostics).toEqual([]);

    const { settings, files } = await bundledDialogue();
    const assets: ExtensionLibraryAsset[] = [
      { guid: speaker.guid, name: speaker.name, type: "speaker", values: speaker.payload as ExtensionLibraryAsset["values"] },
      { guid: sample.guid, name: sample.name, type: "dialogue", values: {}, graph: compiled.graph! },
    ];
    const bundle = await linkExtensionModules(files, settings.gameEntryPoint, platformSymbols("web", { editor: false }), "game");
    const library = loadExtensionGameLibraries([{
      extensionGuid: GUID, libraryName: "dialogue", label: "Dialogue", settings: {}, assets, classes: [], bundle,
    }]).dialogue as unknown as {
      onPresent(listener: (presentation: Record<string, unknown>) => void): () => void;
      advance(): boolean;
      choose(id: string): boolean;
      getFlag(flag: string): boolean;
      startDialogue(name: string): Promise<boolean>;
    };

    const presented: unknown[] = [];
    const stop = library.onPresent((presentation) => {
      presented.push(presentation);
      // The player reads each line, then picks the second choice.
      queueMicrotask(() => {
        if (presentation.kind === "line") library.advance();
        if (presentation.kind === "choice") library.choose((presentation.choices as Array<{ id: string }>)[1]!.id);
      });
    });
    expect(library.getFlag("refusedLantern")).toBe(false);
    expect(await library.startDialogue("Sample Dialogue")).toBe(true);
    stop();

    expect(presented).toEqual([
      { kind: "line", dialogue: "Sample Dialogue", speaker: { name: "Guide", color: [0.36, 0.62, 1, 1] }, text: "Hello! Could you help me find my lantern?" },
      { kind: "choice", dialogue: "Sample Dialogue", prompt: "Will you help?", choices: [{ id: "help", text: "Of course" }, { id: "refuse", text: "Not now" }] },
      { kind: "end", dialogue: "Sample Dialogue" },
    ]);
    expect(library.getFlag("refusedLantern")).toBe(true);
    // No Dialogue has this name.
    expect(await library.startDialogue("Missing")).toBe(false);

    // With nothing subscribed, the default presenter logs each line and takes the first choice, so the run ends.
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await library.startDialogue("Sample Dialogue")).toBe(true);
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      "Guide: Hello! Could you help me find my lantern?",
      "Will you help? [Of course | Not now] -> Of course",
      "Guide: Thank you! It was by the old well.",
    ]);
  }, 30_000);
});
