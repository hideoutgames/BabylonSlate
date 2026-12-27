import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { setEngineDefaultMaterialViewportUnlit } from "./default-material";
import { HapticLightingBlock } from "./haptic-lighting-block";
import { isEditorHelperMesh } from "./helper-mesh";
import { isSkyboxMesh } from "./skybox";

export type ViewportShadingMode = "pbr" | "unlit" | "wireframe";

type LightingMaterial = Material & {
  unlit?: boolean;
  disableLighting?: boolean;
};

type ShadingRestore = {
  wireframe: boolean;
  pointsCloud: boolean;
  unlit?: boolean;
  disableLighting?: boolean;
  lightingBlocks: HapticLightingBlock[];
  /** Whether the Material was last asked for the unlit look of its lighting blocks. */
  drawsUnlit: boolean;
};

/** Viewport modes restyle authored world meshes only, never editor or debug helpers. */
export function isViewportShadingTarget(mesh: Mesh): boolean {
  return !isEditorHelperMesh(mesh);
}

const viewportWires = new WeakSet<Material>();

/** Whether `material` is solid and only the Wireframe viewport mode draws it as wires; outlines still follow its shape. */
export function drawsViewportWires(material: Material): boolean {
  return viewportWires.has(material);
}

function lightingMaterial(material: Material): LightingMaterial {
  return material as LightingMaterial;
}

/**
 * Session overlay for editor Viewport Mode (PBR / Unlit / Wireframe). Wireframe
 * draws unlit too, so the wires keep each Material's color in an unlit scene.
 * Mutates live materials and restores authored flags; does not write scene
 * documents.
 */
export class ViewportShadingOverlay {
  private current: ViewportShadingMode = "pbr";
  private readonly originals = new WeakMap<Material, ShadingRestore>();
  /** Each lighting block's authored look. Materials drawing one graph share its block, and each has defines of its own. */
  private readonly authoredUnlit = new WeakMap<HapticLightingBlock, boolean>();
  private lightsEnabledRestore = true;
  private capturedLights = false;
  private readonly scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  setMode(mode: ViewportShadingMode): void {
    this.current = mode;
    this.apply();
  }

  apply(): void {
    if (!this.capturedLights) {
      this.lightsEnabledRestore = this.scene.lightsEnabled;
      this.capturedLights = true;
    }
    this.scene.lightsEnabled =
      this.current === "pbr" ? this.lightsEnabledRestore : false;

    const applied = new Set<Material>();
    for (const mesh of this.scene.meshes) {
      if (!(mesh instanceof Mesh) || !isViewportShadingTarget(mesh)) continue;
      // Skyboxes display their cubemap through PBR reflections, which Unlit
      // removes. Keep the background intact in every surface shading mode.
      if (isSkyboxMesh(mesh)) continue;
      const material = mesh.material ?? this.scene.defaultMaterial;
      if (!material || applied.has(material)) continue;
      applied.add(material);
      this.snapshot(material);
      this.applyFlags(material);
    }
  }

  private snapshot(material: Material): void {
    if (this.originals.has(material)) return;
    const lit = lightingMaterial(material);
    this.originals.set(material, {
      wireframe: material.wireframe,
      pointsCloud: material.pointsCloud,
      unlit: "unlit" in lit ? Boolean(lit.unlit) : undefined,
      disableLighting:
        "disableLighting" in lit ? Boolean(lit.disableLighting) : undefined,
      lightingBlocks:
        material instanceof NodeMaterial
          ? material.attachedBlocks
              .filter((block): block is HapticLightingBlock => block instanceof HapticLightingBlock)
          : [],
      drawsUnlit: false,
    });
  }

  private applyFlags(material: Material): void {
    const original = this.originals.get(material);
    if (!original) return;
    const lit = lightingMaterial(material);
    const previousFill = material.fillMode;
    const previousUnlit = lit.unlit;
    const previousDisableLighting = lit.disableLighting;
    const drawsUnlit = this.current !== "pbr";
    if (this.current === "wireframe" && !original.wireframe && !original.pointsCloud) viewportWires.add(material);
    else viewportWires.delete(material);
    if (this.current === "wireframe") {
      material.fillMode = Material.WireFrameFillMode;
    } else if (original.wireframe) {
      material.fillMode = Material.WireFrameFillMode;
    } else if (original.pointsCloud) {
      material.fillMode = Material.PointFillMode;
    } else {
      material.fillMode = Material.TriangleFillMode;
    }
    if (original.unlit !== undefined) {
      lit.unlit = drawsUnlit ? true : original.unlit;
    }
    if (original.disableLighting !== undefined) {
      lit.disableLighting =
        drawsUnlit ? true : original.disableLighting;
    }
    let changed =
      material.fillMode !== previousFill ||
      lit.unlit !== previousUnlit ||
      lit.disableLighting !== previousDisableLighting;
    setEngineDefaultMaterialViewportUnlit(material, drawsUnlit);
    for (const block of original.lightingBlocks) {
      if (!this.authoredUnlit.has(block)) this.authoredUnlit.set(block, block.unlit);
      block.unlit = drawsUnlit || this.authoredUnlit.get(block)!;
    }
    // Another Material drawing the same graph may have switched the block already: this one's defines still follow.
    if (original.lightingBlocks.length > 0 && original.drawsUnlit !== drawsUnlit) changed = true;
    original.drawsUnlit = drawsUnlit;
    if (!changed) return;
    // Block properties have no invalidating setter. Frozen materials also
    // cache readiness, so refresh both defines and readiness without unfreezing.
    const blocked = this.scene.blockMaterialDirtyMechanism;
    this.scene.blockMaterialDirtyMechanism = false;
    try {
      material.markDirty(true);
      if (material instanceof NodeMaterial && material.isFrozen) {
        // A frozen NodeMaterial can mark the old hot-swapped effect ready
        // while its replacement is compiling, then never revisit the switch.
        // Drop that fallback so readiness follows the requested shader.
        material.resetDrawCache();
      }
    } finally {
      this.scene.blockMaterialDirtyMechanism = blocked;
    }
  }
}
