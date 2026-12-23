import { describe, expect, it, vi } from "vitest";
import {
  FontRegistry,
  type FontFaceHost,
  type FontFaceLike,
} from "./font-registry";

type MockFontHost = FontFaceHost & {
  faces: FontFaceLike[];
  fail: boolean;
  /** Settles a created face's own load; resolves immediately by default. */
  settle?: (descriptors?: FontFaceDescriptors) => Promise<void>;
};

function mockHost(options: { fail?: boolean } = {}): MockFontHost {
  const faces: FontFaceLike[] = [];
  const host: MockFontHost = {
    faces,
    fail: options.fail === true,
    create(family, _source, descriptors) {
      const face: FontFaceLike = {
        family,
        load: async () => {
          await host.settle?.(descriptors);
          if (host.fail) throw new Error("decode failed");
          return face;
        },
      };
      return face;
    },
    add(face) {
      faces.push(face);
    },
    delete(face) {
      const index = faces.indexOf(face);
      if (index >= 0) faces.splice(index, 1);
    },
  };
  return host;
}

describe("FontRegistry", () => {
  it("does not publish a pending face after its source owner is released", async () => {
    const host = mockHost();
    let complete!: () => void;
    host.settle = () => new Promise((resolve) => { complete = resolve; });
    const registry = new FontRegistry(host);
    const loading = registry.register({ guid: "font", family: "Family", bytes: new Uint8Array([1]).buffer });
    registry.unregister("font");
    complete();
    expect(await loading).toBe(false);
    expect(registry.isReady("font")).toBe(false);
    expect(host.faces).toEqual([]);
    registry.dispose();
  });

  it("awaits FontFace load before reporting ready", async () => {
    const registry = new FontRegistry(mockHost());
    const ok = await registry.register({
      guid: "font-1",
      family: "Display Face",
      bytes: new Uint8Array([1, 2, 3]).buffer,
    });
    expect(ok).toBe(true);
    expect(registry.isReady("font-1")).toBe(true);
    expect(registry.consumeDirty()).toBe(true);
    expect(registry.getWarnings()).toEqual([]);
  });

  it("reports a bold face ready only after that face itself loads", async () => {
    const host = mockHost();
    let completeBold!: () => void;
    host.settle = (descriptors) => descriptors?.weight === "700"
      ? new Promise((resolve) => { completeBold = resolve; })
      : Promise.resolve();
    const registry = new FontRegistry(host);
    expect(await registry.register({ guid: "regular", family: "Display", bytes: new Uint8Array([1]).buffer })).toBe(true);
    const bold = registry.register({ guid: "bold", family: "Display", bytes: new Uint8Array([2]).buffer, weight: 700 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(registry.isReady("bold")).toBe(false);
    completeBold();
    expect(await bold).toBe(true);
    expect(registry.isReady("bold")).toBe(true);
  });

  it("records a warning instead of substituting Arial", async () => {
    const registry = new FontRegistry(mockHost({ fail: true }));
    const ok = await registry.register({
      guid: "font-1",
      family: "Missing",
      bytes: new Uint8Array([1]).buffer,
    });
    expect(ok).toBe(false);
    expect(registry.isReady("font-1")).toBe(false);
    expect(registry.getWarnings()[0]?.message).toMatch(/Missing/);
  });

  it("warns when the family is empty or no FontFace host exists", async () => {
    const empty = new FontRegistry(mockHost());
    expect(
      await empty.register({
        guid: "blank",
        family: "  ",
        bytes: new Uint8Array([1]).buffer,
      }),
    ).toBe(false);
    const noHost = new FontRegistry(null);
    expect(
      await noHost.register({
        guid: "x",
        family: "Display",
        bytes: new Uint8Array([1]).buffer,
      }),
    ).toBe(false);
    expect(noHost.getWarnings()[0]?.message).toMatch(/no FontFace host/);
  });

  it("registerAll awaits every face before reporting ready", async () => {
    const registry = new FontRegistry(mockHost());
    const ok = await registry.registerAll([
      {
        guid: "a",
        family: "Display",
        bytes: new Uint8Array([1]).buffer,
      },
      {
        guid: "b",
        family: "Fallback Face",
        bytes: new Uint8Array([2]).buffer,
      },
    ]);
    expect(ok).toBe(true);
    expect(registry.isReady("a")).toBe(true);
    expect(registry.isReady("b")).toBe(true);
  });

  it("adds one document face per font content, including concurrent and repeated registrations", async () => {
    const host = mockHost();
    const registry = new FontRegistry(host);
    const entry = (bytes: BufferSource) => ({ guid: "font-1", family: "Display", bytes });
    expect(
      await Promise.all([
        registry.register(entry(new Uint8Array([1, 2, 3]).buffer)),
        registry.register(entry(new Uint8Array([1, 2, 3]).buffer)),
      ]),
    ).toEqual([true, true]);
    expect(registry.consumeDirty()).toBe(true);
    expect(await registry.registerAll([entry(new Uint8Array([9, 1, 2, 3]).subarray(1))])).toBe(true);
    expect(host.faces).toHaveLength(1);
    expect(registry.consumeDirty()).toBe(false);
  });

  // Every Play asset load measured its Fonts in a registry of its own, and the browser parsed each file again.
  it("shares one parsed face between registries until the last lets go, and loads it again after that", async () => {
    const host = mockHost();
    const create = vi.spyOn(host, "create");
    const view = new FontRegistry(host);
    const measuring = new FontRegistry(host);
    const entry = (guid: string) => ({ guid, family: "Display", bytes: new Uint8Array([1, 2, 3]).buffer });
    expect(await Promise.all([view.register(entry("font-1")), measuring.register(entry("font-1"))])).toEqual([true, true]);
    expect(await measuring.register(entry("built-in-copy"))).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    view.dispose();
    expect(host.faces).toHaveLength(1);
    expect(measuring.isReady("font-1")).toBe(true);
    measuring.unregister("font-1");
    expect(host.faces).toHaveLength(1);
    measuring.dispose();
    expect(host.faces).toEqual([]);
    const next = new FontRegistry(host);
    expect(await next.register(entry("font-1"))).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("fails every registry that shares a face the browser cannot decode, and tries it anew for the next", async () => {
    const host = mockHost({ fail: true });
    const entry = { guid: "font-1", family: "Display", bytes: new Uint8Array([1]).buffer };
    const registries = [new FontRegistry(host), new FontRegistry(host)];
    expect(await Promise.all(registries.map((registry) => registry.register(entry)))).toEqual([false, false]);
    expect(registries.map((registry) => registry.getWarnings().length)).toEqual([1, 1]);
    expect(host.faces).toEqual([]);
    host.fail = false;
    expect(await registries[0]!.register(entry)).toBe(true);
    expect(host.faces).toHaveLength(1);
  });

  it("replaces a font's face only after changed content loads", async () => {
    const host = mockHost();
    const registry = new FontRegistry(host);
    await registry.register({ guid: "font-1", family: "Display", bytes: new Uint8Array([1]).buffer });
    const [original] = host.faces;
    host.fail = true;
    expect(await registry.register({ guid: "font-1", family: "Display", bytes: new Uint8Array([2]).buffer })).toBe(false);
    expect(host.faces).toEqual([original]);
    host.fail = false;
    expect(await registry.register({ guid: "font-1", family: "Display", bytes: new Uint8Array([3]).buffer })).toBe(true);
    expect(host.faces).toHaveLength(1);
    expect(host.faces[0]).not.toBe(original);
  });

  it("ends only its own holds on dispose, including a registration still loading", async () => {
    const host = mockHost();
    const sibling = new FontRegistry(host);
    const registry = new FontRegistry(host);
    const entry = { guid: "font-1", family: "Display", bytes: new Uint8Array([1]).buffer };
    await sibling.register(entry);
    await registry.register(entry);
    const loading = registry.register({ ...entry, guid: "font-2" });
    registry.dispose();
    expect(registry.isReady("font-1")).toBe(false);
    await loading;
    expect(await registry.register({ ...entry, guid: "font-3" })).toBe(false);
    expect(host.faces).toHaveLength(1);
    sibling.dispose();
    expect(host.faces).toEqual([]);
  });
});
