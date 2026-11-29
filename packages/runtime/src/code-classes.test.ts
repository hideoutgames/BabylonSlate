import { describe, expect, it } from "vitest";
import { Actor, ClassRegistry } from "@haptic/object-model";
import { ScriptHost, type CompiledScript, type ScriptHostServices } from "./script-host";

/** A deferred `ctx.delay` per call, which the test settles. */
function harness() {
  const waits: Array<{ owner: unknown; resolve: () => void; reject: (error: unknown) => void }> = [];
  const reported: unknown[] = [];
  const classRegistry = new ClassRegistry();
  for (const [id, parentClassId] of [["Loader", "Actor"], ["FastLoader", "Loader"], ["Caller", "Actor"]] as const) {
    classRegistry.register({ id, parentClassId, kind: "actor", variables: [], implementedInterfaces: [] });
  }
  const services: ScriptHostServices = {
    log: () => {},
    print: () => {},
    destroyActor: () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: (_seconds, owner) => new Promise<void>((resolve, reject) => { waits.push({ owner, resolve, reject }); }),
    reportError: (error) => reported.push(error),
    classRegistry,
  };
  return { host: new ScriptHost(services), waits, reported };
}

/**
 * The module the editor compiles a Code class with an `async` method to (`code-compile.ts`): its `__define`, and the
 * export a graph's Call reaches, whose call description marks it latent.
 */
function loaderScript(classId: string, parentClassId: string, body: string): CompiledScript {
  return {
    assetGuid: `${classId}-asset`, classId, parentClassId, anchors: [], code: { fields: [] },
    source: [
      `export function __define(Parent) { return class ${classId} extends Parent { ${body} }; }`,
      `const __codeCall0 = Object.freeze({ classId: ${JSON.stringify(classId)}, result: { kind: "output", output: "Return Value" }, latent: true });`,
      "export function Load(ctx) { return ctx.codeInvoke(ctx, \"load\", [ctx.args[\"N\"]], __codeCall0); }",
    ].join("\n"),
    entryPoints: [{ name: "__define", isAsync: false }, { name: "Load", isAsync: true, title: "Load" }],
  };
}

/**
 * A graph's Begin Play that Calls Load on its Target and then sets After to the Return Value, as a latent Call: like
 * the compiled module's `__latent` driver, it waits on a thenable and goes on at once with any other value.
 */
const CALLER: CompiledScript = {
  assetGuid: "Caller-asset", classId: "Caller", parentClassId: "Actor", anchors: [],
  source: [
    "export function onBeginPlay(ctx) {",
    "  ctx.self.setVariable('before', 1);",
    "  const result = ctx.invokeFunction(ctx.self.getVariable('target'), 'Load', { N: 3 });",
    "  const after = (value) => { ctx.self.setVariable('after', value['Return Value']); };",
    "  if (typeof result.then === 'function') return result.then(after);",
    "  after(result);",
    "}",
  ].join("\n"),
  entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: true }],
};

const ASYNC_LOAD = "async load(n) { await this.ctx.delay(1); if (n < 0) throw new Error('negative'); return n * 2; }";

async function start(scripts: CompiledScript[]) {
  const setup = harness();
  await setup.host.replaceScripts([...scripts, CALLER]);
  const loader = new Actor({ classId: scripts[scripts.length - 1]!.classId });
  const caller = new Actor({ classId: "Caller" });
  caller.setVariable("target", loader);
  return { ...setup, loader, caller, beginPlay: () => setup.host.invokeEvent("Caller", "onBeginPlay", caller) };
}

const settle = async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve(); };

describe("a graph's Call of an async Code method", () => {
  it("goes on only after the method's Promise settles, with its value on Return Value", async () => {
    const { waits, reported, caller, beginPlay } = await start([loaderScript("Loader", "Actor", ASYNC_LOAD)]);
    beginPlay();
    expect(caller.getVariable("before")).toBe(1);
    await settle();
    // The method waits on its delay, so the nodes after the Call have not run.
    expect(waits).toHaveLength(1);
    expect(caller.getVariable("after")).toBeUndefined();
    waits[0]!.resolve();
    await settle();
    expect(caller.getVariable("after")).toBe(6);
    expect(reported).toEqual([]);
  });

  it("reports a failure once as the method's error and does not run the nodes after the Call", async () => {
    const { host, waits, reported, caller } = await start([loaderScript("Loader", "Actor", ASYNC_LOAD)]);
    const call = host.createContext(caller, 0, 0).invokeFunction(caller.getVariable("target") as Actor, "Load", { N: -1 }) as PromiseLike<unknown>;
    const after: string[] = [];
    void call.then(() => after.push("continued"), (error: Error) => after.push(error.message));
    waits[0]!.resolve();
    await settle();
    expect(reported.map((error) => (error as Error).message)).toEqual(["negative"]);
    // The caller's chain ends quietly: its continuation gets the cancellation, which nothing reports again.
    expect(after).toEqual(["Script continuation cancelled: the Code method it waited for failed."]);

    // A wait inside the method that fails is the method's failure too.
    const { reported: graphReported, caller: graphCaller, waits: graphWaits, beginPlay } = await start([loaderScript("Loader", "Actor", ASYNC_LOAD)]);
    beginPlay();
    await settle();
    graphWaits[0]!.reject(new Error("lost"));
    await settle();
    expect(graphReported.map((error) => (error as Error).message)).toEqual(["lost"]);
    expect(graphCaller.getVariable("after")).toBeUndefined();
  });

  it("drops the caller's continuation when the caller is destroyed while the method waits", async () => {
    const { waits, reported, caller, beginPlay } = await start([loaderScript("Loader", "Actor", ASYNC_LOAD)]);
    beginPlay();
    await settle();
    caller.destroyed = true;
    waits[0]!.resolve();
    await settle();
    expect(caller.getVariable("after")).toBeUndefined();
    expect(reported).toEqual([]);
  });

  it("continues at once when a child overrides the async method with a sync one", async () => {
    const { waits, caller, beginPlay } = await start([
      loaderScript("Loader", "Actor", ASYNC_LOAD),
      loaderScript("FastLoader", "Loader", "load(n) { return n * 10; }"),
    ]);
    beginPlay();
    expect(waits).toHaveLength(0);
    expect(caller.getVariable("after")).toBe(30);
  });
});
