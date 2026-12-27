import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { AssetRegistry, decodeProjectZip, exportProjectZip, pluginContentRoot, projectContentRoot, type ImportResult } from "@haptic/assets";
import { HAPTIC_DTS_FILE, IDE_TSCONFIG_FILE, ideTsconfig } from "../lib/code-ide-types";
import { codeIdeFilesKey, syncCodeIdeFiles } from "./code-ide-files";

const encoder = new TextEncoder();

function code(guid: string, name: string, parentClass = "Actor"): ImportResult {
  const document = { source: `export default class ${name} extends ${parentClass} {}\n` };
  return {
    guid, type: "Code", name, version: 1, dependencies: [], parentClass, payload: {},
    chunks: [{ id: "document", kind: "document", mime: "application/json", data: encoder.encode(JSON.stringify(document)) }],
  };
}

async function project() {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("ide.hproject");
  await storage.mkdir("assets", true);
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  return { storage, registry };
}

describe("syncCodeIdeFiles", () => {
  it("writes haptic.d.ts and a tsconfig.json when they are missing, and nothing while they are current", async () => {
    const { storage, registry } = await project();
    await registry.createAsset("project", "Code/Mover.code.hasset", code("mover", "Mover"));

    expect(await syncCodeIdeFiles(storage, registry.list())).toEqual([HAPTIC_DTS_FILE, IDE_TSCONFIG_FILE]);
    expect(await storage.readText(IDE_TSCONFIG_FILE)).toBe(ideTsconfig());
    expect(await storage.readText(HAPTIC_DTS_FILE)).toContain('declare const Mover: typeof import("./assets/Code/Mover").default;');

    const writes = vi.spyOn(storage, "writeText");
    expect(await syncCodeIdeFiles(storage, registry.list())).toEqual([]);
    expect(writes).not.toHaveBeenCalled();
  });

  it("follows the Code assets as they are created, renamed and deleted", async () => {
    const { storage, registry } = await project();
    await registry.createAsset("project", "Code/Mover.code.hasset", code("mover", "Mover"));
    await syncCodeIdeFiles(storage, registry.list());
    const declared = async () => [...(await storage.readText(HAPTIC_DTS_FILE)).matchAll(/^declare const (\w+): typeof import\("([^"]+)"\)/gm)]
      .map((match) => `${match[1]} ${match[2]}`);

    await registry.createAsset("project", "Code/Walker.code.hasset", code("walker", "Walker", "Mover"));
    expect(await syncCodeIdeFiles(storage, registry.list())).toEqual([HAPTIC_DTS_FILE]);
    expect(await declared()).toEqual(["Mover ./assets/Code/Mover", "Walker ./assets/Code/Walker"]);

    await registry.renameAsset("walker", "Runner");
    await syncCodeIdeFiles(storage, registry.list());
    expect(await declared()).toEqual(["Mover ./assets/Code/Mover", "Runner ./assets/Code/Runner"]);

    await registry.deleteAsset("mover");
    await syncCodeIdeFiles(storage, registry.list());
    expect(await declared()).toEqual(["Runner ./assets/Code/Runner"]);
  });

  it("never touches a tsconfig.json the project has", async () => {
    const { storage, registry } = await project();
    await storage.writeText(IDE_TSCONFIG_FILE, '{ "compilerOptions": { "strict": true } }\n');
    expect(await syncCodeIdeFiles(storage, registry.list())).toEqual([HAPTIC_DTS_FILE]);
    expect(await storage.readText(IDE_TSCONFIG_FILE)).toBe('{ "compilerOptions": { "strict": true } }\n');
  });

  it("writes plain project files: in the project ZIP, never assets the game exports", async () => {
    const { storage, registry } = await project();
    await registry.createAsset("project", "Code/Mover.code.hasset", code("mover", "Mover"));
    await syncCodeIdeFiles(storage, registry.list());

    const rescanned = new AssetRegistry(storage);
    await rescanned.mountRoot(projectContentRoot());
    // Export and Play pack registry assets only.
    expect(rescanned.list().map((asset) => asset.path)).toEqual(["assets/Code/Mover.code.hasset"]);
    const zipped = decodeProjectZip(await exportProjectZip(storage)).map((file) => file.path);
    expect(zipped).toEqual(expect.arrayContaining([HAPTIC_DTS_FILE, IDE_TSCONFIG_FILE, "assets/Code/Mover.ts"]));
  });

  it("keys a regeneration on the Code assets' paths and, with Code, on the graph Classes' members only", async () => {
    const { registry } = await project();
    const door = (functions: unknown[]) => ({ guid: "door", type: "Class", name: "Door", version: 1, dependencies: [], parentClass: "Actor", payload: { functions, variables: [] }, chunks: [] });
    await registry.createAsset("project", "Door.class.hasset", door([]));
    // Without Code nothing is declared, whatever the graph Classes are.
    expect(codeIdeFilesKey(registry.list())).toBe("");
    await registry.createAsset("project", "Code/Mover.code.hasset", code("mover", "Mover"));
    const before = codeIdeFilesKey(registry.list());
    await registry.createAsset("project", "Other/Notes.hasset", { guid: "m", type: "Material", name: "Notes", version: 1, dependencies: [], payload: {}, chunks: [] });
    expect(codeIdeFilesKey(registry.list())).toBe(before);
    await registry.renameAsset("mover", "Walker");
    expect(codeIdeFilesKey(registry.list())).toBe('project:assets/Code/Walker.code.hasset:Actor:Walker\nassets/Door.class.hasset:["Actor",[],[],[],[],[]]');
    await registry.deleteAsset("door");
    await registry.createAsset("project", "Door.class.hasset", door([{ id: "fn", name: "Open", pins: [] }]));
    expect(codeIdeFilesKey(registry.list())).toBe('project:assets/Code/Walker.code.hasset:Actor:Walker\nassets/Door.class.hasset:["Actor",[{"id":"fn","name":"Open","pins":[]}],[],[],[],[]]');
    // A class renamed in its source keeps its file's path.
    const renamed = registry.list().map((asset) => asset.header.type === "Code" ? { ...asset, header: { ...asset.header, payload: { codeClassName: "Runner" } } } : asset);
    expect(codeIdeFilesKey(renamed)).not.toBe(codeIdeFilesKey(registry.list()));
    // A Script Interface's functions are declared too.
    await registry.createAsset("project", "Usable.scriptinterface.hasset", { guid: "usable", type: "ScriptInterface", name: "Usable", version: 1, dependencies: [], payload: { methods: [{ name: "Use", pins: [] }] }, chunks: [] });
    expect(codeIdeFilesKey(registry.list())).toBe('project:assets/Code/Walker.code.hasset:Actor:Walker\nassets/Door.class.hasset:["Actor",[{"id":"fn","name":"Open","pins":[]}],[],[],[],[]]\nassets/Usable.scriptinterface.hasset:["Usable",[{"name":"Use","pins":[]}]]');
    // So are a graph Class's Event Dispatchers, an Enum's members and a Structure's fields.
    const withInterface = codeIdeFilesKey(registry.list());
    await registry.deleteAsset("door");
    await registry.createAsset("project", "Door.class.hasset", { ...door([{ id: "fn", name: "Open", pins: [] }]), payload: { functions: [{ id: "fn", name: "Open", pins: [] }], variables: [], dispatchers: [{ id: "d", name: "Opened", pins: [] }] } });
    expect(codeIdeFilesKey(registry.list())).not.toBe(withInterface);
    // And its custom events, which Code calls as functions.
    const withDispatcher = codeIdeFilesKey(registry.list());
    await registry.deleteAsset("door");
    await registry.createAsset("project", "Door.class.hasset", { ...door([]), payload: { functions: [{ id: "fn", name: "Open", pins: [] }], variables: [], dispatchers: [{ id: "d", name: "Opened", pins: [] }], events: [{ id: "e", name: "Knock", pins: [] }] } });
    expect(codeIdeFilesKey(registry.list())).not.toBe(withDispatcher);
    // And its components, which Code reads as members; moving one changes nothing declared.
    const withComponent = async (x: number) => {
      await registry.deleteAsset("door");
      await registry.createAsset("project", "Door.class.hasset", { ...door([]), payload: { functions: [], variables: [],
        components: [{ id: "move", classId: "MovementComponent", transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }] } });
      return codeIdeFilesKey(registry.list());
    };
    const placed = await withComponent(0);
    expect(placed).toContain('["move","MovementComponent",null]');
    expect(await withComponent(5)).toBe(placed);
    await registry.createAsset("project", "Team.enum.hasset", { guid: "team", type: "Enum", name: "Team", version: 1, dependencies: [], payload: { members: [{ name: "Red", value: 0 }] }, chunks: [] });
    expect(codeIdeFilesKey(registry.list()).split("\n").at(-1)).toBe('assets/Team.enum.hasset:["Team","team",[{"name":"Red","value":0}]]');
  });

  it("declares enabled plugins' Code classes: a project plugin's by its .ts, an engine plugin's loosely", async () => {
    const { storage, registry } = await project();
    await storage.mkdir("plugins/Flight/assets", true);
    await registry.mountRoot(pluginContentRoot({ id: "plugin:flight", pathPrefix: "plugins/Flight/assets" }));
    await registry.createAsset("plugin:flight", "Glider.code.hasset", code("glider", "Glider"));
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    await engine.mkdir("Hover/assets", true);
    const engineRoot = pluginContentRoot({ id: "plugin:hover", pathPrefix: "Hover/assets", storage: engine });
    await registry.mountRoot(engineRoot);
    await registry.createAsset("plugin:hover", "Hover.code.hasset", code("hover", "Hover"));

    await syncCodeIdeFiles(storage, registry.list(), (asset) => registry.getRoot(asset.rootId));
    const dts = await storage.readText(HAPTIC_DTS_FILE);
    expect(dts).toContain('declare const Glider: typeof import("./plugins/Flight/assets/Glider").default;');
    expect(dts).toContain("declare const Hover: any;");

    // Disabling a plugin unmounts its root: the class leaves the file.
    registry.unmountRoot("plugin:flight");
    await syncCodeIdeFiles(storage, registry.list(), (asset) => registry.getRoot(asset.rootId));
    expect(await storage.readText(HAPTIC_DTS_FILE)).not.toContain("Glider");
  });
});
