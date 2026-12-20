import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { ShadowDepthWrapper } from "@babylonjs/core/Materials/shadowDepthWrapper";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { isEffectLinking, retireOwnedEffect, type OwnedEffectRetirement } from "./owned-effect-retirement";

/**
 * Pinned Babylon 9.40 ownership adapter. Babylon's wrapper owns its depth Effects: each shadow-map pass holds one
 * reference, identical casters share one Effect (keyed by their source Effect and the depth defines), and it releases
 * them on a define or source change (`_setDepthEffect`), when a caster's base Effect or mesh goes
 * (`_deleteDepthWrapperEffect`), when a shadow map's render pass is released (`_releaseRenderPass`, through the deferred
 * `DrawWrapper.dispose`, which the patch keeps while its program links) and on `dispose`. The two immediate releases
 * would delete a program that still links; this adapter keeps such an Effect until its compile settles, and releases
 * the vertex array objects the released Effects bound. On `dispose` it also releases the base programs the standalone
 * material created in shadow passes, which the visible source material does not own.
 */
type DepthPass = { drawWrapper: DrawWrapper; sourceEffect: Effect | null; depthDefines: string };
type NativeShadowResources = {
  _subMeshToDepthWrapper: { mm: Map<SubMesh | null, Map<ShadowGenerator, Array<DepthPass | undefined>>> };
  _subMeshToEffect: Map<SubMesh | null, [Effect, number | undefined, unknown]>;
  _makeEffect(subMesh: SubMesh, defines: string[], generator: ShadowGenerator, passId: number): Effect | null;
  _setDepthEffect(passes: Array<DepthPass | undefined>, passId: number, effect: Effect, materialDefines: unknown, sourceEffect: Effect, depthDefines: string): Effect;
  _deleteDepthWrapperEffect(subMesh: SubMesh | null): void;
};

export class AuthoredShadowDepthWrapper extends ShadowDepthWrapper {
  private released: Promise<void> | undefined;
  private readonly retirements = new Set<OwnedEffectRetirement>();
  /** The caster `_makeEffect` builds for, whose geometry bound the depth Effect `_setDepthEffect` replaces. */
  private building: SubMesh | null = null;
  private get native(): NativeShadowResources { return this as unknown as NativeShadowResources; }
  constructor(material: NodeMaterial) {
    super(material, material.getScene(), { standalone: true, doNotInjectCode: true });
    const native = this.native;
    const makeEffect = native._makeEffect;
    const setDepthEffect = native._setDepthEffect;
    const deleteEntries = native._deleteDepthWrapperEffect;
    native._makeEffect = (subMesh, defines, generator, passId) => {
      this.building = subMesh;
      try {
        return makeEffect.call(this, subMesh, defines, generator, passId);
      } finally {
        this.building = null;
      }
    };
    native._setDepthEffect = (passes, passId, effect, materialDefines, sourceEffect, depthDefines) => {
      const previous = passes[passId]?.drawWrapper.effect;
      return this.keepLinking(previous && previous !== effect ? [previous] : [], this.building,
        () => setDepthEffect.call(this, passes, passId, effect, materialDefines, sourceEffect, depthDefines));
    };
    native._deleteDepthWrapperEffect = (subMesh) => {
      const effects: Effect[] = [];
      for (const passes of native._subMeshToDepthWrapper.mm.get(subMesh)?.values() ?? []) {
        for (const pass of passes) if (pass?.drawWrapper.effect) effects.push(pass.drawWrapper.effect);
      }
      this.keepLinking(effects, subMesh, () => deleteEntries.call(this, subMesh));
    };
  }
  override isReadyForSubMesh(subMesh: SubMesh, defines: string[], generator: ShadowGenerator, instances: boolean, passId: number): boolean {
    // A disposed generator's passes are released: a late probe must not create an entry nothing releases.
    if (this.released || !generator.getShadowMap()) return false;
    this.pruneRetirements();
    return super.isReadyForSubMesh(subMesh, defines, generator, instances, passId);
  }
  /**
   * Runs one of Babylon's releases of `effects`, keeping each one whose program still links until its compile settles,
   * then releases what `subMesh`'s geometry bound for each Effect that is gone.
   */
  private keepLinking<T>(effects: readonly Effect[], subMesh: SubMesh | null, release: () => T): T {
    const linking = [...new Set(effects)].filter(isEffectLinking);
    for (const effect of linking) effect._refCount += 1;
    const geometry = subMesh?.getRenderingMesh().geometry;
    try {
      return release();
    } finally {
      for (const effect of new Set(effects)) {
        if (!linking.includes(effect)) {
          // A shared Effect keeps the vertex array object its remaining entries bind.
          if (effect.isDisposed) geometry?._releaseVertexArrayObject(effect);
          continue;
        }
        this.retirements.add(retireOwnedEffect(effect, () => {
          effect.dispose();
          if (effect.isDisposed) geometry?._releaseVertexArrayObject(effect);
        }));
      }
    }
  }
  private pruneRetirements(): void {
    for (const retirement of this.retirements) if (retirement.isReleased()) this.retirements.delete(retirement);
  }
  override dispose(): void {
    if (this.released) return;
    // Babylon's dispose forgets the base Effects it recorded: read them first.
    const bases = [...this.native._subMeshToEffect];
    super.dispose();
    // Standalone NodeMaterial readiness creates a separate base program in the
    // shadow pass. The visible source material does not own that program.
    for (const [subMesh, [effect, passId]] of bases) {
      if (passId === undefined) continue;
      const draw = subMesh?._getDrawWrapper(passId);
      if (!draw || draw.effect !== effect) continue;
      draw.setEffect(null);
      subMesh!._removeDrawWrapper(passId);
      subMesh!.getRenderingMesh().geometry?._releaseVertexArrayObject(effect);
      this.retirements.add(retireOwnedEffect(effect, () => effect.dispose()));
    }
    this.released = Promise.all([...this.retirements].map((retirement) => retirement.released)).then(() => { this.retirements.clear(); });
  }
  whenReleased(): Promise<void> { this.dispose(); return this.released!; }
}
