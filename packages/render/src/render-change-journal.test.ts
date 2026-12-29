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

describe("the change log", () => {
  it("keeps its places between frames, and holds no node every reader has read", () => {
    const target = scene();
    const nodes = Array.from({ length: 200 }, (_, index) => new TransformNode(`n${index}`, target));
    const reader = openRenderChangeReader(target);
    const log = (target as unknown as { _hapticRenderChanges: { nodes: unknown[]; kinds: number[] } })._hapticRenderChanges;
    const heard: unknown[] = [];
    const frame = (moved: number) => {
      for (const node of nodes.slice(0, moved)) noteRenderChange(node);
      heard.length = 0;
      expect(reader.drain((node) => heard.push(node))).toBe(true);
      expect(heard).toEqual(nodes.slice(0, moved));
    };
    frame(200);
    frame(3);
    // Cut short, the lists would grow again with the next frame's movers.
    expect([log.nodes.length, log.kinds.length]).toEqual([200, 200]);
    expect(log.nodes.every((node) => node === null)).toBe(true);
    frame(200);
    expect(log.nodes.length).toBe(200);
    reader.dispose();
  });

  it("drops the part every reader has read while a slower one still reads the rest", () => {
    const target = scene();
    const nodes = Array.from({ length: 3000 }, (_, index) => new TransformNode(`n${index}`, target));
    const slow = openRenderChangeReader(target), fast = openRenderChangeReader(target);
    for (const node of nodes.slice(0, 2000)) noteRenderChange(node);
    slow.drain(() => {});
    for (const node of nodes.slice(2000)) noteRenderChange(node);
    fast.drain(() => {});
    expect(renderChangeJournalStats(target)).toMatchObject({ entries: 1000, maxLag: 1000 });
    const { nodes: held } = (target as unknown as { _hapticRenderChanges: { nodes: unknown[] } })._hapticRenderChanges;
    expect(held.filter((node) => node !== null)).toEqual(nodes.slice(2000));
    const heard: unknown[] = [];
    slow.drain((node) => heard.push(node));
    expect(heard).toEqual(nodes.slice(2000));
  });
});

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
