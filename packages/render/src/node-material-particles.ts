import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import { BaseParticleSystem } from "@babylonjs/core/Particles/baseParticleSystem";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";

type NativeParticleBinder = (
  system: IParticleSystem, blend: number,
  onCompiled?: (effect: Effect) => void, onError?: (effect: Effect, errors: string) => void,
  effect?: Effect, defines?: unknown, joined?: string,
) => void;
type ParticleMaterialInternals = { _createEffectForParticles: NativeParticleBinder; _checkInternals(effect: Effect): void };
type DefineCheck = Observer<Effect>["callback"];
type Binding = { effect: Effect; check: DefineCheck; wrapper: DrawWrapper };

/**
 * The bind observers Babylon adds to an Effect, one per system and blend mode that draws with it, behind one observer.
 * Systems of one Material share its Effect, and enabling it ran the observer of every one of them for every one's draw:
 * two hundred emitters processed forty thousand Materials' defines and bindings a frame. A draw now runs its own.
 */
type SharedEffect = { observer: Observer<Effect>; checks: Map<IParticleSystem, DefineCheck[]> };
const sharedEffects = new WeakMap<Effect, SharedEffect>();
/** Observers taken over, which their Observable lists a moment longer. */
const taken = new WeakSet<Observer<Effect>>();
/** The system whose `render` runs, and whether its draw's define check has run since it began. */
let drawing: IParticleSystem | null = null;
let checked = false;

function runChecks(effect: Effect, state: Parameters<DefineCheck>[1]): void {
  const shared = sharedEffects.get(effect);
  if (!shared) return;
  // A check that finds a new define leaves the Effect for another: the lists may change meanwhile.
  if (drawing) {
    const own = shared.checks.get(drawing);
    if (!own) return;
    checked = true;
    for (const check of [...own]) check(effect, state);
  } else for (const check of [...shared.checks.values()].flat()) check(effect, state);
}

/** Takes the bind observer Babylon just added to `effect` for `system` into the Effect's own. */
function shareCheck(effect: Effect, added: Observer<Effect>, system: IParticleSystem): DefineCheck {
  effect.onBindObservable.remove(added);
  taken.add(added);
  let shared = sharedEffects.get(effect);
  if (!shared) sharedEffects.set(effect, (shared = { observer: effect.onBindObservable.add(runChecks), checks: new Map() }));
  const own = shared.checks.get(system);
  if (own) own.push(added.callback);
  else shared.checks.set(system, [added.callback]);
  return added.callback;
}

function releaseCheck({ effect, check }: Binding, system: IParticleSystem): void {
  const shared = sharedEffects.get(effect), own = shared?.checks.get(system);
  if (!shared || !own?.includes(check)) return;
  if (own.length > 1) own.splice(own.indexOf(check), 1);
  else shared.checks.delete(system);
  if (shared.checks.size) return;
  sharedEffects.delete(effect);
  effect.onBindObservable.remove(shared.observer);
}

type Renders = { render: (...args: unknown[]) => number };
/** Has `system` say that it draws while it renders. Returns what undoes it. */
function noteDraws(system: IParticleSystem): () => void {
  const target = system as unknown as Renders;
  const prior = Object.getOwnPropertyDescriptor(target, "render"), render = target.render;
  const noted = function (this: unknown, ...args: unknown[]) {
    const outer = drawing, outerChecked = checked;
    drawing = system;
    checked = false;
    try { return render.apply(this, args); } finally { drawing = outer; checked = outerChecked; }
  };
  target.render = noted;
  return () => {
    if (target.render !== noted) return;
    if (prior) Object.defineProperty(target, "render", prior);
    else Reflect.deleteProperty(target, "render");
  };
}

const adapted = new WeakSet<NodeMaterial>();
const boundMaterials = new WeakMap<IParticleSystem, NodeMaterial>();

/**
 * After a bound system's blend mode changed: one that now blends Multiply gets the program that mode draws with,
 * which its binding left out while it blended otherwise. Until it has one Babylon would draw it with the other modes'.
 */
export function syncParticleBlendProgram(system: IParticleSystem): void {
  const material = boundMaterials.get(system);
  if (!material) return;
  const wrappers = (system as unknown as { _customWrappers?: Record<number, DrawWrapper | undefined> })._customWrappers;
  if (wrappers?.[BaseParticleSystem.BLENDMODE_MULTIPLY]) return;
  // The binding leaves it out again unless the system blends Multiply now.
  (material as unknown as ParticleMaterialInternals)._createEffectForParticles(system, BaseParticleSystem.BLENDMODE_MULTIPLY);
}

/**
 * Babylon 9.40's recursive particle binder passes its original empty defines
 * string to a replacement observer. A cached Effect can then append observers
 * indefinitely during the same notification. Keep the current defines and one
 * owned check per system/blend, which only that system's draws run
 * (`SharedEffect`), without changing Engine or prototype state.
 */
export function prepareNodeMaterialParticleBindings(material: NodeMaterial): void {
  if (adapted.has(material)) return;
  const native = material as unknown as ParticleMaterialInternals;
  const original = native._createEffectForParticles;
  if (typeof original !== "function" || original.length !== 6 || typeof native._checkInternals !== "function") {
    throw new Error("Unsupported Babylon particle material binding layout.");
  }
  const priorDescriptor = Object.getOwnPropertyDescriptor(material, "_createEffectForParticles");
  const systems = new Map<IParticleSystem, {
    bindings: Map<number, Binding>;
    disposeObserver: Observer<IParticleSystem> | null;
    drawObserver: Observer<Effect | null> | null;
    stopNoting: () => void;
  }>();
  /** A define check runs: the values it would bind are bound once, right before the draw. */
  let checking = false;
  const bindValues = native._checkInternals;
  const priorValues = Object.getOwnPropertyDescriptor(material, "_checkInternals");
  const bindUnlessChecking = function (this: NodeMaterial, effect: Effect) { if (!checking) bindValues.call(this, effect); };
  native._checkInternals = bindUnlessChecking;
  const checkOnly = (check: DefineCheck): DefineCheck => (effect, state) => {
    const outer = checking;
    // Outside a draw nothing binds the values afterwards.
    checking = drawing !== null;
    try { check(effect, state); } finally { checking = outer; }
  };
  const releaseSystem = (system: IParticleSystem) => {
    const owned = systems.get(system);
    if (!owned) return;
    systems.delete(system);
    if (boundMaterials.get(system) === material) boundMaterials.delete(system);
    for (const binding of owned.bindings.values()) {
      releaseCheck(binding, system);
      // Native particle disposal omits custom wrappers. Release only the
      // concrete wrapper installed by this material's binding.
      binding.wrapper.dispose();
    }
    owned.stopNoting();
    system.onDisposeObservable.remove(owned.disposeObserver);
    system.onBeforeDrawParticlesObservable.remove(owned.drawObserver);
  };
  const bind: NativeParticleBinder = function(system, blend, onCompiled, onError, effect, defines, joined) {
    // Babylon asks for a Multiply program beside the one every other blend mode draws with (`createEffectForParticles`).
    // Only a system that blends so draws it: for any other it would compile and never draw
    // (`syncParticleBlendProgram` asks for it when a bound system's mode becomes Multiply).
    if (blend === BaseParticleSystem.BLENDMODE_MULTIPLY && system.blendMode !== BaseParticleSystem.BLENDMODE_MULTIPLY) return;
    // Material defines and vertex streams depend on the lazily allocated
    // gradient textures. Prepare them before capturing the first custom effect,
    // rather than replacing a mismatched effect during its first native draw.
    if (system instanceof GPUParticleSystem && !effect) system._recreateUpdateEffect();
    let owned = systems.get(system);
    if (!owned) {
      owned = {
        bindings: new Map(),
        disposeObserver: system.onDisposeObservable.addOnce(() => releaseSystem(system)),
        // Emitters' instances of one Material share an Effect (`shareNamedProgram`), whose bind observers run when it is
        // enabled, and not when the previous draw used it too: such a draw has its define check here. Each draw then
        // binds its own system's Material last, right before it draws.
        drawObserver: system.onBeforeDrawParticlesObservable.add((drawn, state) => {
          if (!drawn || boundMaterials.get(system) !== material) return;
          if (drawing === system && !checked) {
            checked = true;
            for (const binding of [...systems.get(system)?.bindings.values() ?? []]) if (binding.effect === drawn) binding.check(drawn, state as never);
          }
          native._checkInternals(drawn);
        }),
        stopNoting: noteDraws(system),
      };
      systems.set(system, owned);
    }
    const previous = owned.bindings.get(blend);
    if (previous) {
      releaseCheck(previous, system);
      owned.bindings.delete(blend);
    }
    if (effect) {
      const current: string[] = [];
      system.fillDefines(current, blend, false);
      joined = current.join("\n");
    }
    original.call(material, system, blend, onCompiled, onError, effect, defines, joined);
    // The pinned native method's final operation adds its one bind observer.
    // Preserve other systems' observers when they share this cached Effect.
    const currentEffect = system.getCustomEffect(blend);
    const observer = currentEffect?.onBindObservable.observers.at(-1);
    const wrapper = (system as unknown as { _customWrappers?: Record<number, DrawWrapper> })._customWrappers?.[blend];
    if (!currentEffect || !observer || taken.has(observer) || observer === sharedEffects.get(currentEffect)?.observer || !(wrapper instanceof DrawWrapper) || wrapper.effect !== currentEffect) {
      throw new Error("Babylon did not install the expected particle binding observer.");
    }
    // The pinned setCustomEffect omits the instanced context flag set by its
    // default GPU effect path. GPU particle attributes advance per particle.
    if (system instanceof GPUParticleSystem && wrapper.drawContext) wrapper.drawContext.useInstancing = true;
    observer.callback = checkOnly(observer.callback);
    owned.bindings.set(blend, { effect: currentEffect, check: shareCheck(currentEffect, observer, system), wrapper });
    boundMaterials.set(system, material);
    // DrawWrapper.dispose delays the Effect, but destroys its draw context
    // immediately. A define change occurs inside onBind, before the current
    // draw consumes that context: retire the whole wrapper after frame.
    if (previous && previous.wrapper !== wrapper) {
      const retired = previous.wrapper;
      const engine = material.getScene().getEngine();
      const frameObserver = engine.onEndFrameObservable.addOnce(() => {
        engine.onDisposeObservable.remove(disposeObserver);
        retired.dispose();
      });
      const disposeObserver = engine.onDisposeObservable.addOnce(() => {
        engine.onEndFrameObservable.remove(frameObserver);
        retired.dispose(true);
      });
    }
  };
  native._createEffectForParticles = bind;
  adapted.add(material);
  material.onDisposeObservable.addOnce(() => {
    for (const system of systems.keys()) releaseSystem(system);
    if (native._createEffectForParticles === bind) {
      if (priorDescriptor) Object.defineProperty(material, "_createEffectForParticles", priorDescriptor);
      else Reflect.deleteProperty(material, "_createEffectForParticles");
    }
    if (native._checkInternals === bindUnlessChecking) {
      if (priorValues) Object.defineProperty(material, "_checkInternals", priorValues);
      else Reflect.deleteProperty(material, "_checkInternals");
    }
    adapted.delete(material);
  });
}
