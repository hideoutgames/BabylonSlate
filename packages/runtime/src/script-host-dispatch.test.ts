import { describe, expect, it, vi } from "vitest";
import { InfiniteLoopError } from "@haptic/debugger";
import { Actor, ActorComponent, ClassRegistry, InterfaceRegistry, type TickContext } from "@haptic/object-model";
import { ScriptHost, type CompiledScript, type ScriptHostServices } from "./script-host";
import { RuntimeContinuationCancelled } from "./simulation-waits";

function services(extras: Partial<ScriptHostServices> = {}): ScriptHostServices {
  return {
    log: () => {},
    print: () => {},
    destroyActor: () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {},
    reportError: () => {},
    ...extras,
  };
}

function script(
  classId: string,
  source: string,
  extra: Partial<CompiledScript> = {},
): CompiledScript {
  return { assetGuid: `${classId}-asset`, classId, source, anchors: [], entryPoints: [], ...extra };
}

const tick: TickContext = {
  dt: 0.25,
  tickIndex: 7,
  world: { rngNextFloat: () => 0 },
};

function interfaces(outputs: Record<string, unknown> = {}): InterfaceRegistry {
  const registry = new InterfaceRegistry();
  registry.register({ guid: "probe", name: "Probe", methods: [{ name: "Probe", outputs }] });
  return registry;
}

describe("ScriptHost nested dispatch", () => {
  it("runs a called custom event and an interface handler inside the caller's frame", async () => {
    const host = new ScriptHost(services({ interfaceRegistry: interfaces() }));
    await host.load(script("Hero", [
      "export function onTick(ctx) { ctx.invokeCustomEvent(ctx.self, 'OnPing', {}); ctx.callInterface(ctx.self, 'probe', 'Probe', {}); }",
      "export function OnPing(ctx) { ctx.self.setVariable('event', [ctx.deltaSeconds, ctx.tickIndex]); }",
      "export function Probe(ctx) { ctx.self.setVariable('handler', [ctx.deltaSeconds, ctx.tickIndex]); return {}; }",
    ].join("\n"), {
      entryPoints: [
        { name: "onTick", event: "onTick", isAsync: false },
        { name: "OnPing", event: "OnPing", isAsync: false },
        { name: "Probe", isAsync: false },
      ],
      interfaceImplementations: [{ interfaceGuid: "probe", method: "Probe", exportName: "Probe" }],
    }));
    const hero = new Actor({ classId: "Hero", implementedInterfaces: ["probe"] });
    host.bindInterfaceHandlers(hero);

    host.hooksFor("Hero")!.onTick!(hero, tick);

    expect(hero.getVariable("event")).toEqual([0.25, 7]);
    expect(hero.getVariable("handler")).toEqual([0.25, 7]);
  });

  it("runs a function called on another object against that object's variables, not the caller's variable store", async () => {
    const host = new ScriptHost(services());
    await host.load(script("Hero", "export function Read(ctx) { return { hp: ctx.$getVariable('hp') }; }", {
      entryPoints: [{ name: "Read", isAsync: false }],
    }));
    const caller = new Actor({ classId: "Hero", guid: "caller" });
    const other = new Actor({ classId: "Hero", guid: "other" });
    other.setVariable("hp", 7);
    // An Animation Graph's scripts run on the actor while reading the graph component's variables.
    const store = new Actor({ classId: "Hero", guid: "store" });
    store.setVariable("hp", 99);
    const ctx = host.createContext(caller, 0, 0, {}, { variableStore: store });

    expect(ctx.invokeFunction(caller, "Read", {})).toEqual({ hp: 99 });
    expect(ctx.invokeFunction(other, "Read", {})).toEqual({ hp: 7 });
  });

  it("reports whether a tick has anything to run for a Class: its own or an inherited Event Tick, or an input event", async () => {
    const classRegistry = new ClassRegistry();
    for (const [id, parentClassId] of [["Idle", "Actor"], ["Ticker", "Actor"], ["Child", "Ticker"], ["Listener", "Actor"]] as const) {
      classRegistry.register({ id, parentClassId, kind: "actor", variables: [], implementedInterfaces: [] });
    }
    const host = new ScriptHost(services({ classRegistry }));
    const entry = (name: string, event: string) => ({ entryPoints: [{ name, event, isAsync: false }] });
    await host.load(script("Idle", "export function begin(ctx) {}", entry("begin", "onBeginPlay")));
    await host.load(script("Ticker", "export function tick(ctx) {}", entry("tick", "onTick")));
    await host.load(script("Child", "export function begin(ctx) {}", { ...entry("begin", "onBeginPlay"), parentClassId: "Ticker" }));
    await host.load(script("Listener", "export function input(ctx) {}", entry("input", "onInput")));

    expect(["Idle", "Ticker", "Child", "Listener", "Unscripted"].map((classId) => host.classTicks(classId)))
      .toEqual([false, true, true, true, false]);
    // A reload that adds Event Tick is seen at once.
    await host.load(script("Idle", "export function tick(ctx) {}", entry("tick", "onTick")));
    expect(host.classTicks("Idle")).toBe(true);
  });

  it("indexes a module's entry points on its first dispatch instead of scanning them on every tick", async () => {
    const host = new ScriptHost(services());
    const points: CompiledScript["entryPoints"] = [
      ...Array.from({ length: 4 }, (_, index) => ({ name: `OnCustom${index}`, event: `OnCustom${index}`, isAsync: false })),
      { name: "onTick", event: "onTick", isAsync: false },
      { name: "Helper", isAsync: false },
    ];
    const hero = script("Hero", [
      ...points.filter((point) => point.name !== "onTick").map((point) => `export function ${point.name}(ctx) {}`),
      "export function onTick(ctx) { ctx.self.setVariable('ticks', (ctx.self.getVariable('ticks') ?? 0) + 1); }",
    ].join("\n"));
    let reads = 0;
    Object.defineProperty(hero, "entryPoints", { enumerable: true, get: () => { reads += 1; return points; } });
    await host.load(hero);
    const actor = new Actor({ classId: "Hero" });
    const hooks = host.hooksFor("Hero")!;

    hooks.onTick!(actor, tick);
    const indexed = reads;
    for (let index = 0; index < 5; index++) hooks.onTick!(actor, tick);

    expect(actor.getVariable("ticks")).toBe(6);
    expect(reads).toBe(indexed);
  });

  it("aborts the tick when an interface handler or animation rule exceeds the loop guard", async () => {
    const reportError = vi.fn();
    const host = new ScriptHost(services({
      interfaceRegistry: interfaces(),
      reportError,
      checkInfiniteLoop: () => { throw new InfiniteLoopError(); },
    }));
    await host.replaceScripts([
      script("Hero", [
        "export function onTick(ctx) { ctx.callInterface(ctx.self, 'probe', 'Probe', {}); ctx.self.setVariable('after', true); }",
        "export function Probe(ctx) { ctx.checkInfiniteLoop(); return {}; }",
      ].join("\n"), {
        entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }, { name: "Probe", isAsync: false }],
        interfaceImplementations: [{ interfaceGuid: "probe", method: "Probe", exportName: "Probe" }],
      }),
      script("Rule", "export function evaluate(ctx) { ctx.checkInfiniteLoop(); return { enter: true }; }",
        { entryPoints: [{ name: "evaluate", event: "onAnimRule", isAsync: false }] }),
    ]);
    const hero = new Actor({ classId: "Hero", implementedInterfaces: ["probe"] });
    host.bindInterfaceHandlers(hero);

    expect(() => host.hooksFor("Hero")!.onTick!(hero, tick)).toThrow(InfiniteLoopError);
    expect(hero.getVariable("after")).toBeUndefined();
    expect(() => host.invokeAnimRule("Rule", hero)).toThrow(InfiniteLoopError);
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it("never runs a member call on the running object when its receiver is null", async () => {
    const host = new ScriptHost(services({ interfaceRegistry: interfaces({ value: 5 }) }));
    await host.load(script("Hero", [
      "export function onTick(ctx) {",
      "  ctx.invokeCustomEvent(null, 'OnPing', {});",
      "  ctx.invokeFunction(null, 'Jump', {});",
      "  ctx.$setVariableOn(null, 'hp', 99);",
      "  ctx.self.setVariable('read', [ctx.$getVariableFrom(null, 'hp'), ctx.getComponentById(null, 'mesh'), ctx.callComponentFunction(null, 'play', {})]);",
      "  ctx.self.setVariable('interface', ctx.callInterface(undefined, 'probe', 'Probe', {}));",
      "}",
      "export function OnPing(ctx) { ctx.self.setVariable('ping', true); }",
      "export function Jump(ctx) { ctx.self.setVariable('jumped', true); return {}; }",
      "export function Probe(ctx) { ctx.self.setVariable('probed', true); return { value: 1 }; }",
    ].join("\n"), {
      entryPoints: [
        { name: "onTick", event: "onTick", isAsync: false },
        { name: "OnPing", event: "OnPing", isAsync: false },
        { name: "Jump", isAsync: false },
        { name: "Probe", isAsync: false },
      ],
      interfaceImplementations: [{ interfaceGuid: "probe", method: "Probe", exportName: "Probe" }],
    }));
    const hero = new Actor({ classId: "Hero", implementedInterfaces: ["probe"] });
    hero.setVariable("hp", 10);
    host.bindInterfaceHandlers(hero);

    host.hooksFor("Hero")!.onTick!(hero, tick);

    expect(hero.getVariable("ping")).toBeUndefined();
    expect(hero.getVariable("jumped")).toBeUndefined();
    expect(hero.getVariable("probed")).toBeUndefined();
    expect(hero.getVariable("hp")).toBe(10);
    expect(hero.getVariable("read")).toEqual([undefined, null, {}]);
    expect(hero.getVariable("interface")).toEqual({ value: 5 });
  });

  it("hands a null access to the host's reporter at the node, logs it as an error without one, and never throws", () => {
    const message = "Hero: \"Target\" on Destroy Actor is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.";
    const location = { assetGuid: "hero", graphId: "main", nodeId: "destroy", kind: "call" as const, member: "Destroy Actor" };
    const reported: unknown[] = [];
    const reporting = new ScriptHost(services({ reportNullAccess: (access) => { reported.push(access); } }));
    reporting.createContext(null, 0, 0).nullAccess(location, message);
    expect(reported).toEqual([{ message, location: { assetGuid: "hero", graphId: "main", nodeId: "destroy" } }]);

    const logged: unknown[][] = [];
    const logging = new ScriptHost(services({ log: (...args) => { logged.push(args); } }));
    logging.createContext(null, 0, 0).nullAccess(location, message);
    expect(logged).toEqual([["error", "Script", message]]);
  });

  it("returns the method's pin defaults when Call Interface has no receiver", () => {
    const host = new ScriptHost(services({ interfaceRegistry: interfaces({ value: 5 }) }));
    expect(host.createContext(null, 0, 0).callInterface(null, "probe", "Probe")).toEqual({ value: 5 });
  });

  it("runs a function in every module of its class, awaiting a latent one first", async () => {
    const host = new ScriptHost(services());
    await host.replaceScripts([
      script("MathLib", "export async function Add(ctx) { await ctx.delay(0); ctx.args.log.push('a'); return { value: 1 }; }",
        { assetGuid: "math-a", entryPoints: [{ name: "Add", isAsync: true }] }),
      script("MathLib", "export function Add(ctx) { ctx.args.log.push('b'); return { value: 2 }; }",
        { assetGuid: "math-b", entryPoints: [{ name: "Add", isAsync: false }] }),
    ]);
    const log: string[] = [];

    const result = await host.createContext(null, 0, 0).invokeFunction("MathLib", "Add", { log });

    expect(log).toEqual(["a", "b"]);
    expect(result).toEqual({ value: 2 });
  });

  it("ends the caller's graph when a function's wait is replaced or the caller is destroyed meanwhile", async () => {
    const waits: Array<{ owner: unknown; resolve: () => void; reject: (error: unknown) => void }> = [];
    const reported: unknown[] = [];
    const host = new ScriptHost(services({
      delay: (_seconds, owner) => new Promise<void>((resolve, reject) => { waits.push({ owner, resolve, reject }); }),
      reportError: (error) => reported.push(error),
    }));
    await host.replaceScripts([
      script("WaitLib", "export async function Wait(ctx) { await ctx.delay(1); return { done: true }; }",
        { entryPoints: [{ name: "Wait", isAsync: true }] }),
    ]);
    const settle = (call: unknown) => (call as Promise<unknown>).then((value) => ({ value }), (error: Error) => ({ error: error.message }));

    // A Function Library's wait belongs to the object that called it.
    const caller = new Actor({ classId: "Hero" });
    const replaced = settle(host.createContext(caller, 0, 0).invokeFunction("WaitLib", "Wait"));
    expect(waits[0]!.owner).toBe(caller);
    // Retriggerable Delay rejects the earlier wait like this when it is called again.
    waits[0]!.reject(new RuntimeContinuationCancelled("retriggered"));
    expect(await replaced).toEqual({ error: "Script continuation cancelled: its Retriggerable Delay was called again." });

    const destroyed = settle(host.createContext(caller, 0, 0).invokeFunction("WaitLib", "Wait"));
    caller.destroyed = true;
    waits[1]!.resolve();
    expect(await destroyed).toEqual({ error: "Script continuation cancelled: its owner was destroyed." });
    expect(reported).toEqual([]);
  });

  it("lets hooks held across a script reload run the new scripts, and offers none once the class loses them", async () => {
    const host = new ScriptHost(services());
    const beginPlay = { name: "onBeginPlay", event: "onBeginPlay", isAsync: false };
    const onTick = { name: "onTick", event: "onTick", isAsync: false };
    await host.replaceScripts([script("Hero", "export function onBeginPlay(ctx) { ctx.self.setVariable('began', 1); }", { entryPoints: [beginPlay] })]);
    const hero = new Actor({ classId: "Hero" });
    const held = host.hooksFor("Hero")!;
    held.onTick!(hero, tick);
    expect(hero.getVariable("ticked")).toBeUndefined();

    await host.replaceScripts([script("Hero", "export function onTick(ctx) { ctx.self.setVariable('ticked', 2); }", { entryPoints: [onTick] })]);
    held.onTick!(hero, tick);
    expect(hero.getVariable("ticked")).toBe(2);

    await host.replaceScripts([]);
    hero.setVariable("ticked", 0);
    held.onTick!(hero, tick);
    expect(hero.getVariable("ticked")).toBe(0);
    expect(host.hooksFor("Hero")).toBeUndefined();
  });

  it("keeps a static library's Do Once state per calling object", async () => {
    const host = new ScriptHost(services());
    await host.load(script("FlowLib", [
      "export function Once(ctx) {",
      "  const state = ctx.flowState('once');",
      "  if (state.done) return { fired: false };",
      "  state.done = true;",
      "  return { fired: true };",
      "}",
    ].join("\n"), { entryPoints: [{ name: "Once", isAsync: false }] }));
    const first = host.createContext(new Actor({ classId: "Hero" }), 0, 0);
    const second = host.createContext(new Actor({ classId: "Hero" }), 0, 0);

    expect(first.invokeFunction("FlowLib", "Once")).toEqual({ fired: true });
    expect(first.invokeFunction("FlowLib", "Once")).toEqual({ fired: false });
    expect(second.invokeFunction("FlowLib", "Once")).toEqual({ fired: true });
  });
});

describe("ScriptHost console commands", () => {
  it("keeps each command's reported result when it runs a nested command", async () => {
    const host: ScriptHost = new ScriptHost(services({ executeConsoleCommand: (command) => host.invokeCommand(command, {}) }));
    await host.replaceScripts([
      script("Outer", "export function onCommandRun(ctx) { ctx.reportCommand(true, 'outer'); ctx.executeConsoleCommand('Inner'); }",
        { entryPoints: [{ name: "onCommandRun", event: "onCommandRun", isAsync: false }] }),
      script("Inner", "export function onCommandRun(ctx) { ctx.reportCommand(false, 'inner'); }",
        { entryPoints: [{ name: "onCommandRun", event: "onCommandRun", isAsync: false }] }),
    ]);

    expect(host.invokeCommand("Outer", {})).toEqual({ success: true, output: "outer" });
  });

  it("fails a command whose handler throws", async () => {
    const reportError = vi.fn();
    const host = new ScriptHost(services({ reportError }));
    await host.load(script("Broken", "export function onCommandRun() { throw new Error('boom'); }",
      { entryPoints: [{ name: "onCommandRun", event: "onCommandRun", isAsync: false }] }));

    expect(host.invokeCommand("Broken", {})).toEqual({ success: false, output: "boom" });
    expect(reportError).toHaveBeenCalledOnce();
  });
});

describe("ScriptHost actor and component writes", () => {
  it("ignores transform writes with non-finite values, a missing rotator, or a destroyed actor", () => {
    const teleportActor = vi.fn();
    const host = new ScriptHost(services({ teleportActor }));
    const actor = new Actor({ classId: "Hero" });
    const ctx = host.createContext(actor, 0, 0);
    const before = structuredClone(actor.transform);

    ctx.setActorLocation(actor, { x: Number.NaN, y: 0, z: 0 });
    ctx.addActorWorldOffset(actor, { x: Number.POSITIVE_INFINITY, y: 0, z: 0 });
    ctx.setActorRotation(actor, null as never);
    ctx.setActorScale(actor, { x: 1, y: Number.NaN, z: 1 });
    ctx.setActorTransform(actor, { position: { x: 1, y: 2, z: 3 }, scale: { x: Number.NaN, y: 1, z: 1 } });
    actor.destroyed = true;
    ctx.setActorLocation(actor, { x: 1, y: 2, z: 3 });

    expect(actor.transform).toEqual(before);
    expect(teleportActor).not.toHaveBeenCalled();
  });

  it("keeps the current parent and owner when Attach Actor or Set Owner names a destroyed actor", () => {
    const attachToBone = vi.fn();
    const host = new ScriptHost(services({ attachToBone }));
    const child = new Actor({ classId: "Hero" });
    const parent = new Actor({ classId: "Hero" });
    const stale = new Actor({ classId: "Hero" });
    stale.destroyed = true;
    const ctx = host.createContext(child, 0, 0);
    ctx.attachActor(child, parent);
    ctx.setOwner(child, parent);
    attachToBone.mockClear();

    ctx.attachActor(child, stale);
    ctx.setOwner(child, stale);

    expect(child.getVariable("parentId")).toBe(parent.guid);
    expect(child.getVariable("ownerId")).toBe(parent.guid);
    expect(attachToBone).not.toHaveBeenCalled();
  });

  it("fires On Text Changed once when its handler sets the same text again", async () => {
    const host = new ScriptHost(services());
    await host.load(script("Hero", [
      "export function onTextChanged(ctx) {",
      "  ctx.self.setVariable('changes', (ctx.self.getVariable('changes') ?? 0) + 1);",
      "  ctx.callComponentFunction(ctx.getComponentById(ctx.self, 'label'), 'setText', { text: ctx.args.text });",
      "}",
    ].join("\n"), {
      entryPoints: [{ name: "onTextChanged", event: "onTextChanged", isAsync: false, componentId: "label" }],
    }));
    const hero = new Actor({ classId: "Hero" });
    const label = new ActorComponent({ classId: "Text3DComponent", guid: "label" });
    hero.attachComponent(label);

    host.createContext(hero, 0, 0).callComponentFunction(label, "setText", { text: "Hi" });

    expect(label.getVariable("text")).toBe("Hi");
    expect(hero.getVariable("changes")).toBe(1);
  });

  it("applies a different text set inside On Text Changed without firing it again", async () => {
    const host = new ScriptHost(services());
    await host.load(script("Hero", [
      "export function onTextChanged(ctx) {",
      "  ctx.self.setVariable('changes', (ctx.self.getVariable('changes') ?? 0) + 1);",
      "  ctx.callComponentFunction(ctx.getComponentById(ctx.self, 'label'), 'setText', { text: ctx.args.text + '!' });",
      "}",
    ].join("\n"), {
      entryPoints: [{ name: "onTextChanged", event: "onTextChanged", isAsync: false, componentId: "label" }],
    }));
    const hero = new Actor({ classId: "Hero" });
    const label = new ActorComponent({ classId: "Text3DComponent", guid: "label" });
    hero.attachComponent(label);
    const ctx = host.createContext(hero, 0, 0);

    ctx.callComponentFunction(label, "setText", { text: "Hi" });
    expect(label.getVariable("text")).toBe("Hi!");
    expect(hero.getVariable("changes")).toBe(1);

    // The guard lasts only for the running handler: a later write fires again.
    ctx.callComponentFunction(label, "setText", { text: "Bye" });
    expect(label.getVariable("text")).toBe("Bye!");
    expect(hero.getVariable("changes")).toBe(2);
  });

  it("refuses native component calls on a destroyed component", () => {
    const playSound = vi.fn();
    const host = new ScriptHost(services({ playSound }));
    const hero = new Actor({ classId: "Hero" });
    const label = new ActorComponent({ classId: "Text3DComponent", variables: { text: "Old" } });
    const audio = new ActorComponent({ classId: "AudioComponent", variables: { audioAssetGuid: "sound" } });
    hero.attachComponent(label);
    hero.attachComponent(audio);
    label.destroyed = true;
    audio.destroyed = true;
    const ctx = host.createContext(hero, 0, 0);

    ctx.callComponentFunction(label, "setText", { text: "New" });
    ctx.callComponentFunction(audio, "playAudio", {});

    expect(label.getVariable("text")).toBe("Old");
    expect(playSound).not.toHaveBeenCalled();
  });

  it("applies scalar XYZ transform setters and rejects non-finite scalar coordinates", () => {
    const teleportActor = vi.fn();
    const host = new ScriptHost(services({ teleportActor }));
    const actor = new Actor({ classId: "Hero" });
    const ctx = host.createContext(actor, 0, 0);

    ctx.setActorLocationXYZ(actor, Number.NaN, 2, 3);
    ctx.addActorWorldOffsetXYZ(actor, 1, Number.POSITIVE_INFINITY, 0);
    ctx.setActorScaleXYZ(actor, 1, 2, Number.NaN);
    expect(teleportActor).not.toHaveBeenCalled();

    ctx.setActorLocationXYZ(actor, 1, 2, 3);
    ctx.addActorWorldOffsetXYZ(actor, 4, -1, 2);
    ctx.setActorScaleXYZ(actor, 2, 3, 4);
    expect(actor.transform.position).toEqual({ x: 5, y: 1, z: 5 });
    expect(actor.transform.scale).toEqual({ x: 2, y: 3, z: 4 });
    expect(teleportActor).toHaveBeenCalledTimes(3);
  });

  it("reuses pooled contexts across sync ticks while keeping reentrant and latent contexts isolated", async () => {
    let resumeLatent: (() => void) | null = null;
    const seenContexts: unknown[] = [];
    const host = new ScriptHost(services({
      delay: () => new Promise<void>((resolve) => { resumeLatent = resolve; }),
    }));
    await host.load(script("Hero", [
      "export function onOuter(ctx) {",
      "  const beforeSelf = ctx.self;",
      "  const beforeArg = ctx.args.tag;",
      "  ctx.invokeCustomEvent(ctx.args.other, 'onInner', { tag: 'inner' });",
      "  ctx.self.setVariable('outerCheck', ctx.self === beforeSelf && ctx.args.tag === beforeArg);",
      "  ctx.self.setVariable('outerCtx', ctx);",
      "}",
      "export function onInner(ctx) {",
      "  ctx.self.setVariable('innerTag', ctx.args.tag);",
      "  ctx.self.setVariable('innerCtx', ctx);",
      "}",
      "export async function onLatent(ctx) {",
      "  const mySelf = ctx.self;",
      "  await ctx.delay(0.1);",
      "  ctx.self.setVariable('latentOk', ctx.self === mySelf && ctx.args.token === 'kept');",
      "}",
    ].join("\n"), {
      entryPoints: [
        { name: "onOuter", event: "onOuter", isAsync: false },
        { name: "onInner", event: "onInner", isAsync: false },
        { name: "onLatent", event: "onLatent", isAsync: true },
      ],
    }));

    const a = new Actor({ classId: "Hero", guid: "a" });
    const b = new Actor({ classId: "Hero", guid: "b" });
    host.invokeEvent("Hero", "onOuter", a, { tag: "outer", other: b });
    expect(a.getVariable("outerCheck")).toBe(true);
    expect(b.getVariable("innerTag")).toBe("inner");
    // Reentrant outer and inner calls received distinct live contexts.
    expect(a.getVariable("outerCtx")).not.toBe(b.getVariable("innerCtx"));
    seenContexts.push(a.getVariable("outerCtx"));

    // Subsequent non-reentrant sync call reuses a pooled context.
    host.invokeEvent("Hero", "onInner", b, { tag: "reuse" });
    expect(seenContexts.includes(b.getVariable("innerCtx")) || b.getVariable("innerCtx") === a.getVariable("outerCtx")).toBe(true);

    // Latent call keeps its dedicated context intact even while sync calls run before it resumes.
    host.invokeEvent("Hero", "onLatent", a, { token: "kept" });
    host.invokeEvent("Hero", "onInner", b, { tag: "interleaved" });
    expect(resumeLatent).not.toBeNull();
    resumeLatent!();
    await Promise.resolve();
    await Promise.resolve();
    expect(a.getVariable("latentOk")).toBe(true);
  });
});
