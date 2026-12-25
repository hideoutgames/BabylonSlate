import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { noteRenderChange, openRenderChangeReader, renderChangeJournalStats } from "./render-change-journal";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
});

function scene(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine);
}

describe("renderChangeJournalStats", () => {
  it("is null for a Scene without a reader, then tells the entries and how far the slowest reader is behind", () => {
    const target = scene();
    const nodes = [new TransformNode("a", target), new TransformNode("b", target), new TransformNode("c", target)];
    expect(renderChangeJournalStats(target)).toBeNull();
    const fast = openRenderChangeReader(target);
    const slow = openRenderChangeReader(target);
    for (const node of nodes) noteRenderChange(node);
    expect(renderChangeJournalStats(target)).toEqual({ entries: 3, readers: 2, maxLag: 3, overflowed: 0 });
    fast.drain(() => {});
    // The undrained reader keeps every entry and is three behind.
    expect(renderChangeJournalStats(target)).toEqual({ entries: 3, readers: 2, maxLag: 3, overflowed: 0 });
    slow.drain(() => {});
    expect(renderChangeJournalStats(target)).toEqual({ entries: 0, readers: 2, maxLag: 0, overflowed: 0 });
    fast.dispose();
    slow.dispose();
    expect(renderChangeJournalStats(target)).toBeNull();
  });

  it("counts a reader that lost its place apart: it holds no entry back and starts over once", () => {
    const target = scene();
    const nodes = Array.from({ length: 64 }, (_, index) => new TransformNode(`n${index}`, target));
    const idle = openRenderChangeReader(target), live = openRenderChangeReader(target);
    const frame = () => { for (const node of nodes) noteRenderChange(node); live.drain(() => {}); };
    for (let count = 0; count < (1 << 16) / nodes.length; count++) frame();
    expect(renderChangeJournalStats(target)).toEqual({ entries: 1 << 16, readers: 2, maxLag: 1 << 16, overflowed: 0 });
    for (let count = 0; count < 3000; count++) frame();
    const { entries, maxLag, overflowed } = renderChangeJournalStats(target)!;
    expect(entries).toBeLessThan(4096);
    expect([maxLag, overflowed]).toEqual([0, 1]);
    expect(idle.drain(() => {})).toBe(false);
    expect(renderChangeJournalStats(target)!.overflowed).toBe(0);
    noteRenderChange(nodes[0]!);
    const heard: unknown[] = [];
    expect(idle.drain((node) => heard.push(node))).toBe(true);
    expect(heard).toEqual([nodes[0]]);
  });
});
