import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { IndexedAsset } from "@haptic/assets";
import type { ProjectService } from "../services/project-service";
import { useCodeIdeFiles } from "./use-code-ide-files";

const build = vi.hoisted(() => ({ finish: () => {}, started: 0 }));
// The Engine API's declarations wait for an idle build of the node API, which can outlast the project.
vi.mock("../lib/code-ide-engine-api", () => ({
  codeIdeEngineApi: () => { build.started++; return new Promise((resolve) => { build.finish = () => resolve(undefined); }); },
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("writes nothing for a project closed while the Engine API's declarations were built, and writes them once it is open again", async () => {
  const helper = {
    rootId: "project", path: "assets/Helper.code.hasset",
    header: { guid: "helper", name: "Helper", type: "Code", parentClass: null, payload: {} },
  } as unknown as IndexedAsset;
  const files = new Map<string, string>();
  const project = { guid: "game" as string | null };
  const needsFolder = () => { if (!project.guid) throw new Error("No project folder selected"); };
  const storagePort = {
    readText: async (path: string) => { needsFolder(); return files.get(path) ?? ""; },
    exists: async (path: string) => { needsFolder(); return files.has(path); },
    writeText: async (path: string, text: string) => { needsFolder(); files.set(path, text); },
  };
  const registry = { list: () => [helper], getRoot: () => undefined };
  const service = {
    get guid() { return project.guid; }, get registry() { return project.guid ? registry : null; },
    authoringWriteBlockedReason: null, storagePort,
  } as unknown as ProjectService;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const { rerender } = renderHook(({ epoch }) => useCodeIdeFiles(service, epoch), { initialProps: { epoch: 0 } });
  await vi.waitFor(() => expect(build.started).toBe(1));

  project.guid = null;
  rerender({ epoch: 1 });
  await act(async () => { build.finish(); });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(warn).not.toHaveBeenCalled();
  expect(files.size).toBe(0);

  project.guid = "game";
  rerender({ epoch: 2 });
  await vi.waitFor(() => expect(build.started).toBe(2));
  await act(async () => { build.finish(); });
  await vi.waitFor(() => expect([...files.keys()].sort()).toEqual(["haptic.d.ts", "tsconfig.json"]));
  expect(warn).not.toHaveBeenCalled();
});
