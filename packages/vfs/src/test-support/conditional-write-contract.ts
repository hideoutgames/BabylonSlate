import { expect } from "vitest";
import { isStorageWriteConflict, type ProjectStorage } from "@haptic/core";

const decoder = new TextDecoder();

async function conflict(write: Promise<unknown>): Promise<void> {
  const error = await write.then(() => null, (failure: unknown) => failure);
  expect(isStorageWriteConflict(error), `expected a write conflict, got ${String(error)}`).toBe(true);
}

/**
 * The write contract every writable adapter keeps, on a bound `storage`: a write returns the revision
 * `readBinaryRange` then reports, and a conditional write replaces only the revision it names (or, with
 * null, only a missing file), leaving the file as it was otherwise.
 */
export async function expectConditionalWrites(storage: ProjectStorage, path = "assets/Code/Mover.ts"): Promise<void> {
  const revisionNow = async () => (await storage.readBinaryRange(path, 0, 0)).revision;

  const created = await storage.writeText(path, "one", { expectedRevision: null });
  expect(created.revision).toBe(await revisionNow());
  await conflict(storage.writeText(path, "not created twice", { expectedRevision: null }));
  expect(decoder.decode(await storage.readBinary(path))).toBe("one");

  // Same size as "one": only the revision tells the two apart.
  const second = await storage.writeBinary(path, new TextEncoder().encode("two"), { expectedRevision: created.revision });
  expect(second.revision).not.toBe(created.revision);
  expect(second.revision).toBe(await revisionNow());

  await conflict(storage.writeText(path, "stale", { expectedRevision: created.revision }));
  expect(decoder.decode(await storage.readBinary(path))).toBe("two");
  expect(await revisionNow()).toBe(second.revision);

  const unconditional = await storage.writeText(path, "three");
  expect(unconditional.revision).toBe(await revisionNow());

  const missing = "assets/Code/Missing.ts";
  await conflict(storage.writeText(missing, "never", { expectedRevision: second.revision }));
  expect(await storage.exists(missing)).toBe(false);
}
