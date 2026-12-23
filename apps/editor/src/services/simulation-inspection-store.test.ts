import { afterEach, describe, expect, it, vi } from "vitest";
import type { RuntimeInspectorResult, RuntimeObjectIdentity } from "@haptic/bridge";
import { identitySerializedTransform } from "@haptic/core";
import { SimulationInspectionStore } from "./simulation-inspection-store";
import type { RuntimeInspectionAction } from "./runtime-inspector-client";

const actor: RuntimeObjectIdentity = { sceneInstanceId: "root", actorGuid: "actor", actorToken: 1 };
function result(payload: RuntimeInspectorResult["payload"], commandRevision = 0): RuntimeInspectorResult {
  return { sessionGeneration: 1, requestId: 1, success: true, tickIndex: 1, frameId: 1, commandRevision, identityRevision: 1, payload };
}
const identities = () => result({ kind: "identities", rows: [{ identity: actor, name: "Actor", classId: "Actor", kind: "actor", parent: null }], unchanged: false });
const selection = (target = actor, value = "Before", revision = 0) => result({ kind: "selection", target, classId: "Actor", transform: identitySerializedTransform(), transformCapability: "live",
  properties: [{ key: "name", name: "Name", typeId: "string", capability: "live", value }] }, revision);
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
afterEach(() => vi.useRealTimers());

describe("SimulationInspectionStore", () => {
  it("requests only with a visible consumer and never overlaps reads", async () => {
    vi.useFakeTimers();
    const pending = deferred<RuntimeInspectorResult>();
    const transport = vi.fn(() => pending.promise);
    const store = new SimulationInspectionStore();
    store.attach(transport);
    await vi.advanceTimersByTimeAsync(1000);
    expect(transport).not.toHaveBeenCalled();
    const release = store.consume("identities");
    await vi.advanceTimersByTimeAsync(1000);
    expect(transport).toHaveBeenCalledTimes(1);
    release(); pending.resolve(identities());
    await vi.advanceTimersByTimeAsync(1000);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().rows).toHaveLength(0);
  });

  it("keeps destroyed selection identity and rejects late details after token reuse", async () => {
    vi.useFakeTimers();
    const pending = deferred<RuntimeInspectorResult>();
    const replacement = { ...actor, actorToken: 2 };
    const transport = vi.fn((action: RuntimeInspectionAction) => action.kind === "identities" ? Promise.resolve(identities()) : pending.promise);
    const store = new SimulationInspectionStore(); store.attach(transport); store.select(actor); store.consume("selection");
    await vi.advanceTimersByTimeAsync(0);
    store.select(replacement);
    pending.resolve(selection(actor));
    await Promise.resolve(); await Promise.resolve();
    expect(store.getSnapshot().selected).toEqual(replacement);
    expect(store.getSnapshot().selection).toBeNull();
  });

  it("keeps identity rows read alongside a superseded selection read", async () => {
    vi.useFakeTimers();
    const pending = deferred<RuntimeInspectorResult>();
    // Like the runtime, a known structural revision is answered without rows.
    const transport = vi.fn((action: RuntimeInspectionAction) => action.kind !== "identities" ? pending.promise
      : Promise.resolve(action.knownRevision === 1 ? result({ kind: "identities", rows: [], unchanged: true }) : identities()));
    const store = new SimulationInspectionStore(); store.attach(transport); store.select(actor);
    store.consume("identities"); store.consume("selection");
    await vi.advanceTimersByTimeAsync(0);
    store.select({ ...actor, actorToken: 2 });
    pending.resolve(selection(actor));
    await vi.advanceTimersByTimeAsync(200);
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.mock.calls.filter(([action]) => action.kind === "identities")).toHaveLength(2);
    expect(store.getSnapshot().rows.map(row => row.identity)).toEqual([actor]);
  });

  it("does not let an older poll overwrite an acknowledged mutation", async () => {
    vi.useFakeTimers();
    const oldPoll = deferred<RuntimeInspectorResult>(); let polls = 0;
    const transport = vi.fn((action: RuntimeInspectionAction) => {
      if (action.kind === "identities") return Promise.resolve(identities());
      if (action.kind === "selection") return ++polls === 1 ? Promise.resolve(selection()) : oldPoll.promise;
      return Promise.resolve(result({ kind: "mutation", target: actor, sequence: 3, effectiveValue: "After" }, 2));
    });
    const store = new SimulationInspectionStore(); store.attach(transport); store.select(actor); store.consume("selection");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(200);
    await store.request({ kind: "setProperty", target: actor, property: "name", value: "After" }, { final: true });
    oldPoll.resolve(selection(actor, "Before", 1));
    await Promise.resolve(); await Promise.resolve();
    expect(store.getSnapshot().selection?.properties[0]?.value).toBe("After");
  });

  it("clears an identity error on recovery and then stays quiet while nothing changes", async () => {
    vi.useFakeTimers();
    let polls = 0;
    const transport = vi.fn((action: RuntimeInspectionAction) => {
      if (action.kind !== "identities") return Promise.reject(new Error("unexpected"));
      return ++polls === 1 ? Promise.reject(new Error("offline"))
        : Promise.resolve(result({ kind: "identities", rows: [], unchanged: true }));
    });
    const store = new SimulationInspectionStore(); store.attach(transport); store.consume("identities");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().identityError).toContain("offline");
    await vi.advanceTimersByTimeAsync(200);
    expect(store.getSnapshot().identityError).toBeNull();
    const settled = store.getSnapshot(); const listener = vi.fn(); store.subscribe(listener);
    await vi.advanceTimersByTimeAsync(600);
    expect(polls).toBeGreaterThan(2);
    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(settled);
  });

  it("detaches session data and ignores stopped-session replies", async () => {
    vi.useFakeTimers(); const pending = deferred<RuntimeInspectorResult>();
    const store = new SimulationInspectionStore(); const detach = store.attach(() => pending.promise);
    store.consume("identities"); await vi.advanceTimersByTimeAsync(0); detach();
    pending.resolve(identities()); await vi.advanceTimersByTimeAsync(1000);
    expect(store.getSnapshot()).toMatchObject({ connected: false, rows: [], selected: null });
  });

  it("keeps the pages Load More read when the runtime structure changes", async () => {
    vi.useFakeTimers();
    let names = ["A", "B", "C", "D", "E", "F"];
    let revision = 1;
    // Like the runtime: two rows a page, and a cursor lasts for one structural revision.
    const transport = vi.fn(async (action: RuntimeInspectionAction): Promise<RuntimeInspectorResult> => {
      if (action.kind !== "identities") throw new Error("unexpected");
      if (action.cursor && action.cursor.revision !== revision) return { ...result(undefined), success: false, reason: "The runtime structure changed; restart identity paging." };
      if (!action.cursor && action.knownRevision === revision) return { ...result({ kind: "identities", rows: [], unchanged: true }), identityRevision: revision };
      const start = action.cursor?.actorIndex ?? 0;
      return { ...result({ kind: "identities", unchanged: false,
        rows: names.slice(start, start + 2).map((name) => ({ identity: { ...actor, actorGuid: name }, name, classId: "Actor", kind: "actor", parent: null })),
        ...(start + 2 < names.length ? { nextCursor: { revision, actorIndex: start + 2, componentIndex: -1 } } : {}) }), identityRevision: revision };
    });
    const store = new SimulationInspectionStore(); const detach = store.attach(transport); store.consume("identities");
    const shown = () => store.getSnapshot().rows.map((row) => row.name).join("");
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toBe("AB");
    store.loadMoreIdentities();
    await vi.advanceTimersByTimeAsync(200);
    expect(shown()).toBe("ABCD");
    // An actor spawns: the same number of pages is read again, no more.
    names = ["New", ...names]; revision = 2;
    await vi.advanceTimersByTimeAsync(200);
    expect(shown()).toBe("NewABC");
    expect(store.getSnapshot().moreIdentities).toBe(true);
    // A page asked for as the structure changes is read with the new structure.
    revision = 3;
    store.loadMoreIdentities();
    await vi.advanceTimersByTimeAsync(400);
    expect(shown()).toBe("NewABCDE");
    expect(store.getSnapshot().identityError).toBeNull();
    // Another session starts at its first page.
    detach();
    store.attach(transport);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toBe("NewA");
  });
});
