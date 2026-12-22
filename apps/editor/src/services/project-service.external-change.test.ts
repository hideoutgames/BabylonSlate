import { describe, expect, it } from "vitest";
import { createImportLinks, encodeAssetDocument } from "@haptic/assets";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { createProjectAsset } from "../lib/create-project-asset";
import { trackExternalChanges } from "../testing/external-change-tracker";
import { ProjectService } from "./project-service";

const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 5));

async function scaffolded() {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Changes.hproject");
  const service = new ProjectService(storage);
  await service.loadCurrentProject();
  return { storage, service };
}

const material = (index: number) =>
  encodeAssetDocument({ type: "Material", name: `Rain${index}`, guid: `rain-${index}`, version: 1, payload: {} });

/** Eight Materials in `assets/Weather`, as eight Content Browser imports leave them. */
async function importEight(service: ProjectService) {
  for (let index = 0; index < 8; index += 1) {
    await service.registry!.importFile("project", "Weather", `Rain${index}.hasset`, await material(index));
  }
}

describe("ProjectService Content Browser file operations and the external change snapshot", () => {
  it("reports no external change after importing many assets", async () => {
    const { service } = await scaffolded();
    const rescan = trackExternalChanges(service);
    await importEight(service);
    expect(service.registry!.list().filter((asset) => asset.path.startsWith("assets/Weather/"))).toHaveLength(8);
    expect(await rescan()).toBe("none");
  });

  it("reports no external change after pointing imported or copied Classes at the ones that came with them", async () => {
    const { service } = await scaffolded();
    const registry = service.registry!;
    const enemy = (guid: string, name = "Enemy", parentClass = "Actor") =>
      encodeAssetDocument({ type: "Class", name, guid, version: 1, payload: { members: [], nodes: [], edges: [] } }, { parentClass });
    await registry.importFile("project", "", "Enemy.class.hasset", await enemy("own-enemy"));
    const rescan = trackExternalChanges(service);

    // Eight Classes extend an Enemy that becomes Enemy_2, so each file is written again.
    const names = ["Enemy", ...Array.from({ length: 8 }, (_, index) => `Boss${index}`)];
    const links = createImportLinks(names.map((name) => `${name}.class.hasset`));
    for (const name of names) {
      await registry.importFile("project", "Foes", `${name}.class.hasset`, await enemy(`pack-${name}`, name, name === "Enemy" ? "Actor" : "Enemy"), { links });
    }
    await nextMillisecond();
    await registry.linkImportedAssets(links);
    expect(registry.getByGuid("pack-Boss7")!.header.parentClass).toBe("Enemy_2");
    expect(await rescan([{ path: registry.getByGuid("pack-Boss0")!.path, dirty: true }])).toBe("none");

    expect(await service.registry!.copyFolder("project", "Foes", "")).toBe("Foes_2");
    expect(await rescan()).toBe("none");
  });

  it("offers no Reload From Disk for a new asset opened in a tab, saved or still pending", async () => {
    const { service } = await scaffolded();
    const rescan = trackExternalChanges(service);
    const saved = await createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "", type: "Scene", name: "Saved" });
    const pending = await createProjectAsset({ registry: service.registry!, rootId: "project", folderRelative: "", type: "Scene", name: "Pending", pending: true });
    expect(await rescan([{ path: saved.path, dirty: false }, { path: pending.path, dirty: false }])).toBe("none");
  });

  it("reports no external change after duplicating, copying, moving and deleting assets and folders", async () => {
    const { service } = await scaffolded();
    await importEight(service);
    const registry = () => service.registry!;
    const rescan = trackExternalChanges(service);

    const kinds: Record<string, string> = {};
    const duplicate = await registry().duplicateAsset("rain-0", "project", "Weather");
    kinds.duplicate = await rescan([{ path: duplicate.path, dirty: false }]);
    const copied = await registry().copyFolder("project", "Weather", "");
    kinds.copyFolder = await rescan();
    await nextMillisecond();
    const moved = await registry().moveAsset("rain-1", "project", "Rain1.hasset");
    kinds.move = await rescan([{ path: moved.path, dirty: false }]);
    await registry().moveFolder("project", "Weather", "", "Storm");
    kinds.moveFolder = await rescan();
    for (const guid of ["rain-2", "rain-3", "rain-4", "rain-5", "rain-6", "rain-7", duplicate.header.guid]) await registry().deleteAsset(guid);
    kinds.delete = await rescan();
    await registry().deleteFolder("project", copied);
    kinds.deleteFolder = await rescan();
    expect(kinds).toEqual({ duplicate: "none", copyFolder: "none", move: "none", moveFolder: "none", delete: "none", deleteFolder: "none" });
  });

  it("still reports files another app changed alongside the editor's own file operations", async () => {
    const { storage, service } = await scaffolded();
    await importEight(service);
    const rescan = trackExternalChanges(service);
    // Another app edits one Material and adds eight files.
    await nextMillisecond();
    await storage.writeBinary("assets/Weather/Rain1.hasset", await storage.readBinary("assets/Weather/Rain1.hasset"));
    await storage.mkdir("assets/Outside", true);
    for (let index = 0; index < 8; index += 1) {
      await storage.writeBinary(`assets/Outside/Mist${index}.hasset`, await encodeAssetDocument({ type: "Material", name: `Mist${index}`, guid: `mist-${index}`, version: 1, payload: {} }));
    }
    // The editor's own operations meanwhile, before any rescan.
    await service.registry!.duplicateAsset("rain-0", "project", "Weather");
    await service.registry!.moveAsset("rain-2", "project", "Rain2.hasset");
    await service.registry!.deleteAsset("rain-3");

    expect(await rescan([{ path: "assets/Weather/Rain1.hasset", dirty: false }])).toBe("reload-project");
    // Only the other app's edit is left once its files are taken in.
    await nextMillisecond();
    await storage.writeBinary("assets/Weather/Rain1.hasset", await storage.readBinary("assets/Weather/Rain1.hasset"));
    await service.registry!.deleteAsset("rain-4");
    expect(await rescan([{ path: "assets/Weather/Rain1.hasset", dirty: false }])).toBe("reload-clean");
  });
});
