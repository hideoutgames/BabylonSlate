import { describe, expect, it, vi } from "vitest";
import { encodeGlbJsonBin } from "@haptic/assets";
import { readImportFiles } from "./import-file-reads";

/** A picked file that counts how often it is read whole. */
function picked(name: string, bytes: Uint8Array = new TextEncoder().encode(name)) {
  const file = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  const read = vi.spyOn(file, "arrayBuffer");
  return { name, file, read };
}

const glb = (images: object[]) => encodeGlbJsonBin({ asset: { version: "2.0" }, images }, new Uint8Array(64));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const readAll = (files: Parameters<typeof readImportFiles>[0], signal = new AbortController().signal) => {
  const onRead = vi.fn<(name: string, index: number) => void>();
  return readImportFiles(files, { signal, onRead }).then((reads) => ({ ...reads, onRead }));
};

describe("readImportFiles", () => {
  it("leaves images, sounds and a GLB with its own textures on disk until each is asked for, in the order picked", async () => {
    const files = [picked("Rock.png"), picked("Hit.wav"), picked("Crate.glb", glb([{ bufferView: 0 }])), picked("Lamp.hasset")];
    const { files: batch, read, onRead } = await readAll(files);
    expect(batch.map(({ name }) => name)).toEqual(["Rock.png", "Hit.wav", "Crate.glb", "Lamp.hasset"]);
    expect(files.map((file) => file.read.mock.calls.length)).toEqual([0, 0, 0, 1]);
    expect(onRead.mock.calls).toEqual([["Lamp.hasset", 3]]);
    // Batch preparation may copy an entry; its bytes still find the file.
    expect(text(await read({ ...batch[0]! }.bytes))).toBe("Rock.png");
    expect(text(await read(batch[3]!.bytes))).toBe("Lamp.hasset");
    expect(files.map((file) => file.read.mock.calls.length)).toEqual([1, 0, 0, 1]);
  });

  it.each([
    ["a GLB that names its texture", picked("Crate.glb", glb([{ uri: "Rock.png" }]))],
    ["an FBX", picked("Crate.fbx")],
    ["an atlas JSON", picked("Font-msdf.json")],
  ])("reads the images picked with %s, which its preparation looks into", async (_what, model) => {
    const { files } = await readAll([picked("Rock.png"), model]);
    expect(text(files[0]!.bytes)).toBe("Rock.png");
    expect(files[1]!.bytes.byteLength).toBeGreaterThan(0);
  });

  it("names the file that cannot be read, and reads nothing once cancelled", async () => {
    const broken = picked("Broken.hasset");
    broken.read.mockRejectedValue(new Error("File access expired"));
    await expect(readAll([broken])).rejects.toThrow("Broken.hasset: File access expired");
    const cancelled = AbortSignal.abort(new Error("cancelled"));
    const file = picked("Lamp.hasset");
    await expect(readAll([file], cancelled)).rejects.toThrow("cancelled");
    expect(file.read).not.toHaveBeenCalled();
  });
});
