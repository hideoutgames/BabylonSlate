import { expect, it, vi } from "vitest";
import type { GameAssetIndexEntry } from "@haptic/exporter";
import { withNames } from "./asset-names";
import { browserConsoleWriter } from "./browser-log";

const guid = (index: number) => `${index.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;

/** A catalog of 300 assets, every tenth with a generated entry, that notes which entries are read. */
function countedCatalog() {
  const read = new Set<string>();
  const entries = Array.from({ length: 300 }, (_, index): GameAssetIndexEntry[] => [
    { guid: guid(index), type: "Texture", name: `Brick ${index}`, assetPath: `assets/Brick${index}.hasset` } as GameAssetIndexEntry,
    ...(index % 10 ? [] : [{ guid: `script:${guid(index)}:Foe.v${index}`, type: "CompiledScript", ownerGuid: guid(index) } as GameAssetIndexEntry]),
  ]).flat();
  const assets = entries.map((entry) => new Proxy(entry, { get(target, key, receiver) { read.add(target.guid); return Reflect.get(target, key, receiver) as unknown; } }));
  return { assets, entries, read };
}

const log = (message: string) => ({ type: "log", severity: "log", category: "Script", message });

it("reads no asset for a line without an id, and for one with an id only what it names once the catalog is known", () => {
  const { assets, read } = countedCatalog(), target = { debug: vi.fn(), log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const write = browserConsoleWriter({ assets }, target);
  for (let tick = 0; tick < 50; tick++) write(log(`tick ${tick}: late is not a function, at 12345678 of 2026-12-31`));
  expect(read.size).toBe(0);

  write(log(`Texture ${guid(7)} is damaged.`));
  read.clear();
  write(log(`Texture ${guid(8)} is damaged.`));
  write(log(`script:${guid(20)}:Foe.v20 stopped.`));
  write(log("and a line without one"));
  expect([...read].sort()).toEqual([guid(8), guid(20), `script:${guid(20)}:Foe.v20`]);
  expect(target.log.mock.calls.slice(-4).map(([line]) => line as unknown)).toEqual([
    '[Script] Texture "Brick 7" (assets/Brick7.hasset) is damaged.', '[Script] Texture "Brick 8" (assets/Brick8.hasset) is damaged.',
    '[Script] Compiled Script of Texture "Brick 20" (assets/Brick20.hasset) stopped.', "[Script] and a line without one",
  ]);
});

it("writes each line as the error screen would", () => {
  const { assets, entries } = countedCatalog(), target = { debug: vi.fn(), log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const names = { assets, actorName: (slotId: number) => slotId === 12 ? "Crate" : undefined }, write = browserConsoleWriter(names, target);
  const lines = [
    `texture ${guid(3)}, Asset "${guid(4)}" and ${guid(3)} again`, `script:${guid(10)}:Boss is not known, script:${guid(10)}:Foe.v10 is`, `material:${guid(5)}:unlit`,
    `x${guid(5)} and ${guid(5)}x are no ids`, `${guid(999)} is no asset of this game`, 'No program for "actor-12|mesh" and for "actor-13|mesh"', "", "3.5 - 12",
  ];
  for (const line of lines) write(log(line));
  expect(target.log.mock.calls.map(([line]) => line as unknown)).toEqual(lines.map((line) => `[Script] ${withNames(line, { ...names, assets: entries })}`));
  expect(target.log.mock.calls[0]![0]).toContain('"Brick 3"');
});
