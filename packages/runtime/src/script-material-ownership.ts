import { MaterialObject, PostProcessMaterialObject, type EngineObject, type MaterialInstanceObject } from "@haptic/object-model";
import type { MaterialParameterValue } from "@haptic/bridge";
import type { ScriptHostServices } from "./script-host-services";
import { assetLoadError } from "./asset-preloads";
import { scriptRuns, type ScriptRun } from "./simulation-waits";

/** One set of a scope's material or texture; `by` is the run whose later set replaced it, undefined while none has. */
export type MaterialReplacement = { by?: ScriptRun | null };

/** What `ScriptMaterialOwnership` reads from its `ScriptHost`. */
export interface MaterialOwnershipHost {
  readonly services: ScriptHostServices;
  canInvokeOwner(owner: EngineObject): boolean;
}

/**
 * Script material and texture replacements for one `ScriptHost`: the latest replacement per owner
 * and scope (`material`, `texture:<name>`), so a superseded asynchronous set cancels, and the preload
 * each scope holds for the asset it applied.
 */
export class ScriptMaterialOwnership {
  private readonly materialReplacements = new WeakMap<EngineObject, Map<string, MaterialReplacement>>();
  private readonly materialPreloads = new WeakMap<EngineObject, Map<string, { id: string; guid: string }>>();
  /** Post-process Material Objects holding a preload, released once their pass is gone (`releaseRetiredPostProcessPreloads`). */
  private readonly postProcessHolders = new Set<PostProcessMaterialObject>();
  private readonly host: MaterialOwnershipHost;

  constructor(host: MaterialOwnershipHost) {
    this.host = host;
  }

  beginMaterialReplacement(owner: EngineObject, key: string): MaterialReplacement {
    let latest = this.materialReplacements.get(owner);
    if (!latest) { latest = new Map(); this.materialReplacements.set(owner, latest); }
    const previous = latest.get(key), replacement: MaterialReplacement = {};
    if (previous) previous.by = scriptRuns.current;
    latest.set(key, replacement);
    return replacement;
  }

  async prepareMaterialAsset(guid: string, owner: EngineObject | null): Promise<string> {
    if (!this.host.services.acquireAssets) { await this.host.services.prepareAssets?.([guid], owner); return ""; }
    const result = await this.host.services.acquireAssets([guid], owner);
    if (!result.success) throw assetLoadError(result, "loaded", `Asset ${guid}`);
    return result.preloadId;
  }

  /** Holds `preload` (the asset it keeps loaded) for the owner's scope, releasing the one it replaces. */
  retainMaterialPreload(owner: EngineObject, key: string, preload: { id: string; guid: string } | null): void {
    let scopes = this.materialPreloads.get(owner);
    const previous = scopes?.get(key);
    if (preload?.id) {
      if (!scopes) { scopes = new Map(); this.materialPreloads.set(owner, scopes); }
      scopes.set(key, preload);
      if (owner instanceof PostProcessMaterialObject) this.postProcessHolders.add(owner);
    } else scopes?.delete(key);
    if (previous && previous.id !== preload?.id) this.host.services.releaseAcquiredAssets?.(previous.id);
  }

  /**
   * Releases what each post-process Material Object whose pass is gone held: one unregistered, replaced, or of an
   * owner (a Scene) that was destroyed. Nothing else reaches such an object to release it, and its preloads would keep
   * their assets loaded until Play stops.
   */
  releaseRetiredPostProcessPreloads(): void {
    for (const material of this.postProcessHolders) {
      if (!material.isCurrent()) this.releaseMaterialPreloads(material);
    }
  }

  /** Releases every preload a post-process Material Object holds (Play stops). */
  releaseAllPostProcessPreloads(): void {
    for (const material of this.postProcessHolders) this.releaseMaterialPreloads(material);
  }

  /** A synchronous set keeps the scope's preload only while it holds the asset being set. */
  releaseMaterialPreloadUnlessHolding(owner: EngineObject, key: string, guid: string): void {
    const held = this.materialPreloads.get(owner)?.get(key);
    if (held && held.guid !== guid) this.retainMaterialPreload(owner, key, null);
  }

  releaseMaterialPreloads(owner: EngineObject): void {
    const scopes = this.materialPreloads.get(owner);
    this.materialPreloads.delete(owner);
    if (owner instanceof PostProcessMaterialObject) this.postProcessHolders.delete(owner);
    for (const { id } of scopes?.values() ?? []) this.host.services.releaseAcquiredAssets?.(id);
  }

  setMaterialParameter(
    material: unknown,
    name: string,
    parameter: MaterialParameterValue,
  ): void {
    if (typeof name !== "string" || !name.trim()) return;
    if (this.materialAvailable(material)) this.host.services.setMaterialParameter?.(material, name.trim(), parameter);
    else if (material instanceof MaterialObject) this.host.services.runOnceSpawned?.(material, () => this.setMaterialParameter(material, name, parameter));
  }

  materialAvailable(material: unknown): material is MaterialInstanceObject {
    if (!(material instanceof MaterialObject || material instanceof PostProcessMaterialObject) || !this.host.canInvokeOwner(material)) return false;
    return material instanceof PostProcessMaterialObject ? material.isCurrent() : material.component.getVariable("materialObject") === material;
  }

  /** Ends the script's call where the parameter does not take a Texture of that kind, before anything of the one it has is given up. */
  refuseWrongTextureKind(material: unknown, name: string, guid: string): void {
    const refused = this.materialAvailable(material) && typeof name === "string" ? this.host.services.refusedMaterialTexture?.(material, name.trim(), guid) : null;
    if (refused) throw new Error(refused);
  }

  getMaterialParameter(material: unknown, name: string, kind: MaterialParameterValue["kind"]): MaterialParameterValue | null {
    if (!this.materialAvailable(material) || typeof name !== "string" || !name.trim()) return null;
    return this.host.services.getMaterialParameter?.(material, name.trim(), kind) ?? null;
  }

  resetMaterialParameter(material: unknown, name: string, kind: MaterialParameterValue["kind"]): boolean {
    if (typeof name !== "string" || !name.trim()) return false;
    if (!this.materialAvailable(material)) {
      // As Set Material Parameter's: what an actor spawned this tick is told runs in order after its Begin Play.
      if (material instanceof MaterialObject) this.host.services.runOnceSpawned?.(material, () => { this.resetMaterialParameter(material, name, kind); });
      return false;
    }
    return this.host.services.resetMaterialParameter?.(material, name.trim(), kind) ?? false;
  }
}
