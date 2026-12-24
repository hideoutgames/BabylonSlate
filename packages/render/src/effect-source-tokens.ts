import { ThinEngine } from "@babylonjs/core/Engines/thinEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";

/** What Babylon names an Effect by: shaders of the store, or their sources (a NodeMaterial's). */
type ShaderPath = { vertexToken?: string; fragmentToken?: string; vertexSource?: string; fragmentSource?: string };

type EffectOwner = {
  createEffect(baseName: string | ShaderPath, ...rest: unknown[]): Effect;
  _releaseEffect(effect: Effect): void;
};

/** A shader source some Effect of the Engine is made of. */
type Source = { readonly text: string; readonly token: string; effects: number };

const engines = new WeakMap<EffectOwner, Map<string, Source>>();
const sourcesOf = new WeakMap<Effect, Source[]>();
/** Never counted back: a program cached under a token is never found by a later source. */
let tokens = 0;

/** Shader sources the Engine holds a token for, for tests. */
export function tokenedSourceCount(engine: object): number {
  return engines.get(engine as EffectOwner)?.size ?? 0;
}

let installed = false;

/**
 * Finds an Effect made from shader source by a short token instead of by the source. Babylon looks one up under a string
 * of both sources and the defines, built and hashed anew for each request, and a readiness probe requests every mesh's
 * Effect in every pass: a graph Material's sources are tens of thousands of characters, so the probes of one Scene load
 * spelled out hundreds of megabytes to find programs that already existed, and each Effect kept its key. Equal sources
 * have one token while an Effect uses it, so what shares a program is unchanged.
 */
export function nameEffectSourcesByToken(): void {
  if (installed) return;
  installed = true;
  const prototype = ThinEngine.prototype as unknown as EffectOwner;
  const { createEffect, _releaseEffect } = prototype;
  prototype.createEffect = function (baseName, ...rest) {
    if (typeof baseName === "string" || baseName.vertexToken || baseName.fragmentToken || !baseName.vertexSource || !baseName.fragmentSource)
      return createEffect.call(this, baseName, ...rest);
    let known = engines.get(this);
    if (!known) engines.set(this, known = new Map());
    const vertex = sourceIn(known, baseName.vertexSource), fragment = sourceIn(known, baseName.fragmentSource);
    const effect = createEffect.call(this, { ...baseName, vertexToken: vertex.token, fragmentToken: fragment.token }, ...rest);
    if (!sourcesOf.has(effect)) {
      const sources = [vertex, fragment];
      for (const source of sources) source.effects += 1;
      sourcesOf.set(effect, sources);
    }
    return effect;
  };
  prototype._releaseEffect = function (effect) {
    _releaseEffect.call(this, effect);
    const sources = sourcesOf.get(effect);
    if (!sources) return;
    sourcesOf.delete(effect);
    const known = engines.get(this);
    for (const source of sources) {
      source.effects -= 1;
      if (source.effects === 0 && known?.get(source.text) === source) known.delete(source.text);
    }
  };
}

function sourceIn(known: Map<string, Source>, text: string): Source {
  let source = known.get(text);
  if (!source) known.set(text, source = { text, token: `source ${++tokens}`, effects: 0 });
  return source;
}
