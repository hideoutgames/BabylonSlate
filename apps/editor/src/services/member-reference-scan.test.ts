import { describe, expect, it, vi } from "vitest";
import type { IndexedAsset } from "@haptic/assets";
import { scanMemberReferences, type MemberReferenceRegistry } from "./member-reference-scan";

const getHealth = (id: string, classId?: string) => ({
  id,
  type: "variables.get",
  position: { x: 0, y: 0 },
  data: { variableId: "var-health", ...(classId ? { classId, implicitSelf: false } : {}) },
});
const graph = (...nodes: ReturnType<typeof getHealth>[]) => ({ nodes, edges: [] });

const asset = (guid: string, name: string, parentClass?: string): IndexedAsset =>
  ({ path: `assets/${name}.class.hasset`, rootId: "project", header: { guid, type: "Class", name, ...(parentClass ? { parentClass } : {}) } }) as unknown as IndexedAsset;

/** Hero is referenced by Enemy and Broken; Boss subclasses it; Unrelated has nothing to do with it. */
function fakeRegistry(payloads: Record<string, unknown>) {
  const assets = [asset("hero", "Hero"), asset("enemy", "Enemy"), asset("broken", "Broken"), asset("boss", "Boss", "Hero"), asset("unrelated", "Unrelated")];
  const inbound: Record<string, string[]> = { hero: ["broken", "enemy"] };
  const readAssetDocument = vi.fn(async (guid: string) => {
    if (!(guid in payloads)) throw new Error(`Unreadable ${guid}`);
    return { guid, type: "Class", name: guid, version: 1, payload: payloads[guid] as Record<string, unknown> };
  });
  const registry: MemberReferenceRegistry = {
    list: () => assets,
    getByGuid: (guid) => assets.find((entry) => entry.header.guid === guid),
    getByPath: (path) => assets.find((entry) => entry.path === path),
    showReferences: (guid) => ({ outbound: [], inbound: inbound[guid] ?? [] }),
    readAssetDocument: readAssetDocument as unknown as MemberReferenceRegistry["readAssetDocument"],
  };
  return { registry, readAssetDocument };
}

const parentOf = (id: string) => ({ Boss: "Hero" } as Record<string, string>)[id] ?? null;
const owner = { path: "assets/Hero.class.hasset", name: "Hero", content: graph(getHealth("own")), selfClassId: "Hero" };
const target = { kind: "variable" as const, classId: "Hero", variableId: "var-health" };

describe("scanMemberReferences", () => {
  it("reads the owner, open documents, referencing assets and subclasses, preferring unsaved open content", async () => {
    const { registry, readAssetDocument } = fakeRegistry({
      enemy: graph(),
      boss: graph(getHealth("boss-get")),
      unrelated: graph(getHealth("unrelated-get", "Hero")),
    });
    const result = await scanMemberReferences({
      owner,
      targets: [target],
      registry,
      // Enemy's unsaved edit uses Health; its saved payload does not.
      openDocuments: [{ ref: { path: "assets/Enemy.class.hasset" }, content: graph(getHealth("enemy-get", "Hero")) }],
      parentOf,
    });
    expect(result.byAsset.map((entry) => [entry.assetName, entry.count])).toEqual([["Hero", 1], ["Boss", 1], ["Enemy", 1]]);
    // Broken could not be read; it is reported, not fatal.
    expect(result.unchecked).toBe(1);
    expect(readAssetDocument.mock.calls.map(([guid]) => guid).sort()).toEqual(["boss", "broken"]);
  });

  it("answers at once from memory when no closed asset needs reading", () => {
    const result = scanMemberReferences({
      owner,
      targets: [target],
      registry: null,
      openDocuments: [{ ref: { path: "assets/Other.class.hasset", label: "Other" }, content: graph(getHealth("other", "Hero")) }],
      parentOf,
    });
    expect(result).toEqual({
      total: 2,
      byAsset: [
        { assetGuid: "assets/Hero.class.hasset", assetName: "Hero", count: 1, isThisAsset: true },
        { assetGuid: "assets/Other.class.hasset", assetName: "Other", count: 1, isThisAsset: false },
      ],
      unchecked: 0,
    });
  });

  it("reads nothing else for a target only its own asset can use", () => {
    const { registry, readAssetDocument } = fakeRegistry({});
    const result = scanMemberReferences({
      owner,
      targets: [{ ...target, variableId: "var-tmp", functionId: "fn" }],
      registry,
      openDocuments: [],
      parentOf,
    });
    expect(result).toEqual({ total: 0, byAsset: [], unchecked: 0 });
    expect(readAssetDocument).not.toHaveBeenCalled();
  });
});
