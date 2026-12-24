import { afterEach, describe, expect, it, vi } from "vitest";
import { convertStarterFbx } from "./project-scaffold";

const { convertFbxToGlb } = vi.hoisted(() => ({ convertFbxToGlb: vi.fn(async () => new Uint8Array([7])) }));
vi.mock("@haptic/render/fbx-conversion", () => ({ convertFbxToGlb }));

afterEach(() => {
  vi.unstubAllGlobals();
  convertFbxToGlb.mockClear();
});

/** An FBX worker that takes the buffers moved to it, as a browser's does, and answers with `reply`. */
function stubFbxWorker(reply: { bytes?: Uint8Array; error?: string }) {
  const converted: string[] = [];
  vi.stubGlobal("Worker", class {
    onmessage: ((event: MessageEvent) => void) | null = null;
    postMessage(message: { type: string; file: { name: string } }, transfer: Transferable[]) {
      const { file } = structuredClone(message, { transfer });
      converted.push(file.name);
      queueMicrotask(() => this.onmessage?.({ data: reply } as MessageEvent));
    }
    terminate() {}
  });
  return converted;
}

describe("convertStarterFbx", () => {
  it("converts on the FBX worker, off the editor's thread, and leaves the caller its bytes", async () => {
    const converted = stubFbxWorker({ bytes: new Uint8Array([1, 2]) });
    const bytes = new Uint8Array([3, 4, 5]);
    expect(await convertStarterFbx({ name: "Raptor.fbx", bytes })).toEqual(new Uint8Array([1, 2]));
    expect(converted).toEqual(["Raptor.fbx"]);
    expect(convertFbxToGlb).not.toHaveBeenCalled();
    expect(bytes).toEqual(new Uint8Array([3, 4, 5]));
  });

  it("fails with the converter's own error", async () => {
    stubFbxWorker({ error: "FBX conversion failed: bad header" });
    await expect(convertStarterFbx({ name: "Raptor.fbx", bytes: new Uint8Array([3]) })).rejects.toThrow(/^FBX conversion failed: bad header$/);
  });

  it("converts in place where there is no Worker", async () => {
    vi.stubGlobal("Worker", undefined);
    expect(await convertStarterFbx({ name: "Raptor.fbx", bytes: new Uint8Array([3]) })).toEqual(new Uint8Array([7]));
  });
});
