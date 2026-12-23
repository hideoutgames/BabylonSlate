import { describe, expect, it } from "vitest";
import { Actor, ClassRegistry, EngineObject } from "@haptic/object-model";
import { ScriptHost, type CompiledScript, type ScriptHostServices } from "./script-host";

/** A deferred `ctx.delay` per call, which the test settles. */
function harness() {
  const waits: Array<{ owner: unknown; resolve: () => void; reject: (error: unknown) => void }> = [];
  const reported: unknown[] = [];
  const classRegistry = new ClassRegistry();
  for (const [id, parentClassId] of [["Loader", "Actor"], ["FastLoader", "Loader"], ["Caller", "Actor"], ["Pawn", "Actor"], ["Poker", "Actor"]] as const) {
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
  return { host: new ScriptHost(services), services, waits, reported };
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

/**
 * A Code class `Pawn` as the editor compiles it: its public fields and methods listed on the entry, each method an
 * export a graph's Call reaches by its Title Case name (`methods`: method → export). `body` is the class body.
 */
function pawnScript(body: string, fields: Array<{ field: string; variable: string }>, methods: Record<string, string>): CompiledScript {
  const entries = Object.entries(methods);
  return {
    assetGuid: "Pawn-asset", classId: "Pawn", parentClassId: "Actor", anchors: [], code: { fields, methods: entries.map(([method]) => method) },
    source: [
      `export function __define(Parent) { return class Pawn extends Parent { ${body} }; }`,
      ...entries.map(([method, name]) => `export function ${name}(ctx) { return ctx.codeInvoke(ctx, ${JSON.stringify(method)}, [], Object.freeze({ classId: "Pawn" })); }`),
    ].join("\n"),
    entryPoints: [{ name: "__define", isAsync: false }, ...entries.map(([, name]) => ({ name, isAsync: false, title: name }))],
  };
}

/** A Code class `Poker` whose `poke` runs `body` with `target` (the Pawn) and `self`, and returns what it returns. */
function pokerScript(body: string): CompiledScript {
  return {
    assetGuid: "Poker-asset", classId: "Poker", parentClassId: "Actor", anchors: [], code: { fields: [], methods: ["poke"] },
    source: [
      `export function __define(Parent) { return class Poker extends Parent { poke() { const target = this.self.getVariable("target"); const self = this.self; ${body} } }; }`,
      "export function Poke(ctx) { return ctx.codeInvoke(ctx, \"poke\", [], Object.freeze({ classId: \"Poker\", result: { kind: \"output\", output: \"Return Value\" } })); }",
    ].join("\n"),
    entryPoints: [{ name: "__define", isAsync: false }, { name: "Poke", isAsync: false, title: "Poke" }],
  };
}

describe("another object's Code members, through the engine object's reference", () => {
  const proto = EngineObject.prototype as unknown as Record<string, unknown>;

  async function poking(pawn: CompiledScript, body: string) {
    const setup = harness();
    await setup.host.replaceScripts([pawn, pokerScript(body)]);
    const target = new Actor({ classId: "Pawn" });
    const poker = new Actor({ classId: "Poker" });
    poker.setVariable("target", target);
    const poke = () => (setup.host.createContext(poker, 0, 0).invokeFunction(poker, "Poke", {}) as Record<string, unknown>)["Return Value"];
    return { ...setup, target, poker, poke };
  }

  it("installs one accessor per name while a host needs it, never for a name an engine object has, and removes it with the host", async () => {
    const pawn = pawnScript("health = 10; owner = 1; then() { return 1; } hurt() { return 1; }", [{ field: "health", variable: "Health" }, { field: "owner", variable: "Owner" }], { hurt: "Hurt", then: "Then" });
    const first = harness();
    const second = harness();
    await first.host.replaceScripts([pawn]);
    await second.host.replaceScripts([pawn]);
    expect(Object.getOwnPropertyDescriptor(proto, "health")).toMatchObject({ enumerable: false, configurable: true });
    expect([Object.getOwnPropertyDescriptor(proto, "owner"), Object.getOwnPropertyDescriptor(proto, "then")]).toEqual([undefined, undefined]);
    first.host.dispose();
    // The second host still needs it.
    expect(typeof Object.getOwnPropertyDescriptor(proto, "hurt")?.get).toBe("function");
    second.host.dispose();
    expect([Object.getOwnPropertyDescriptor(proto, "health"), Object.getOwnPropertyDescriptor(proto, "hurt")]).toEqual([undefined, undefined]);
  });

  it("reads as a missing property and assigns an own property while no Code runs, or for an object without the member", async () => {
    const { host, poke, poker } = await poking(
      pawnScript("health = 10;", [{ field: "health", variable: "Health" }], {}),
      "self.health = 'mine'; return [Object.getOwnPropertyDescriptor(self, 'health'), target.health];",
    );
    const plain = new Actor({ classId: "Actor" });
    expect((plain as unknown as Record<string, unknown>).health).toBeUndefined();
    (plain as unknown as Record<string, unknown>).health = 3;
    expect(Object.getOwnPropertyDescriptor(plain, "health")).toEqual({ value: 3, writable: true, enumerable: true, configurable: true });
    // Inside Code, the Poker has no `health`: the write is its own property; the Pawn's is its variable.
    expect(poke()).toEqual([{ value: "mine", writable: true, enumerable: true, configurable: true }, 10]);
    expect(poker.variables.has("Health")).toBe(false);
    host.dispose();
  });

  it("makes the Code instance on a field's first read, so a computed initialiser has run", async () => {
    const { host, poke, target } = await poking(
      pawnScript("spawnedAt = 2 + 3;", [{ field: "spawnedAt", variable: "Spawned At" }], {}),
      "return target.spawnedAt;",
    );
    expect(target.variables.has("Spawned At")).toBe(false);
    expect(poke()).toBe(5);
    expect(target.getVariable("Spawned At")).toBe(5);
    host.dispose();
  });

  it("keeps an object's instance while a load only adds or removes other classes, and makes a new one after a reload", async () => {
    const { host } = harness();
    // A private count the instance keeps itself: a new instance starts it again.
    const counter = loaderScript("Loader", "Actor", "load() { this._count = (this._count ?? 0) + 1; return this._count; }");
    const edited = (script: CompiledScript): CompiledScript => ({ ...script, source: `${script.source}\n// edited` });
    const loader = new Actor({ classId: "Loader" });
    const count = () => (host.createContext(loader, 0, 0).invokeFunction(loader, "Load", {}) as Record<string, unknown>)["Return Value"];
    await host.replaceScripts([counter]);
    expect(count()).toBe(1);
    // Added (a Class loaded on demand), sent again unchanged, removed (a released source), back as it was.
    await host.replaceScripts([counter, CALLER]);
    expect(count()).toBe(2);
    await host.replaceScripts([{ ...counter }, { ...CALLER }]);
    expect(count()).toBe(3);
    await host.replaceScripts([counter]);
    expect(count()).toBe(4);
    await host.replaceScripts([counter, CALLER]);
    expect(count()).toBe(5);
    // A removed class that comes back changed is a reload, as a changed loaded class is.
    await host.replaceScripts([counter]);
    await host.replaceScripts([counter, edited(CALLER)]);
    expect(count()).toBe(1);
    await host.replaceScripts([edited(counter), edited(CALLER)]);
    expect(count()).toBe(1);
    host.dispose();
  });

  it("reaches the reloaded class's members on the next access", async () => {
    const { host, poke, poker } = await poking(
      pawnScript("hurt() { return 'old'; }", [], { hurt: "Hurt" }),
      "return target.hurt();",
    );
    expect(poke()).toBe("old");
    await host.replaceScripts([pawnScript("hurt() { return 'new'; }", [], { hurt: "Hurt" }), pokerScript("return target.hurt();")]);
    expect((host.createContext(poker, 0, 0).invokeFunction(poker, "Poke", {}) as Record<string, unknown>)["Return Value"]).toBe("new");
    host.dispose();
  });

  it("runs a method called on an actor that waits to enter the world once it has, and reports what an async one throws", async () => {
    const setup = harness();
    let entered = false;
    const waiting: Array<() => void> = [];
    setup.services.canRunOwner = (owner) => owner.classId !== "Pawn" || entered;
    setup.services.runOnceSpawned = (_object, call) => { waiting.push(call); return true; };
    await setup.host.replaceScripts([
      pawnScript("heal(by) { this.self.setVariable('health', by); } async flee() { throw new Error('no way out'); }", [], { heal: "Heal", flee: "Flee" }),
      pokerScript("target.flee(); return target.heal(5);"),
    ]);
    const target = new Actor({ classId: "Pawn" });
    const poker = new Actor({ classId: "Poker" });
    poker.setVariable("target", target);
    setup.host.createContext(poker, 0, 0).invokeFunction(poker, "Poke", {});
    expect(target.getVariable("health")).toBeUndefined();
    entered = true;
    for (const call of waiting) call();
    await settle();
    expect(target.getVariable("health")).toBe(5);
    expect(setup.reported).toMatchObject([{ message: "no way out" }]);
    setup.host.dispose();
  });

  it("runs the method as a call on its object, with its own this.ctx, and gives the caller's back after it returns", async () => {
    const { host, poke } = await poking(
      pawnScript("whoAmI() { return this.ctx.self === this.self; }", [], { whoAmI: "Who_Am_I" }),
      "const inside = target.whoAmI(); return [inside, this.ctx.self === self];",
    );
    expect(poke()).toEqual([true, true]);
    host.dispose();
  });
});
