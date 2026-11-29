import { AnimatedInputBlockTypes } from "@babylonjs/core/Materials/Node/Blocks/Input/animatedInputBlockTypes";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import {
  NodeMaterialBlockConnectionPointTypes,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import type { Scene } from "@babylonjs/core/scene";
import { PrecisionDate } from "@babylonjs/core/Misc/precisionDate";
import { frameWorkMs } from "./frame-clock";
import { isSceneGameTimePaused, sceneGameTimeNow } from "./scene-game-time";

/**
 * Authored Time: elapsed seconds on the scene clock, including render-only redraws.
 * Preview Scenes render independently of the shared Engine's frame loop, so a
 * frame-delta accumulation could be stale.
 */
export class GameTimeInputBlock extends InputBlock {
  constructor(name: string) {
    super(name, undefined, NodeMaterialBlockConnectionPointTypes.Float);
    // Any animation type other than None registers the block for `animate`.
    this.animationType = AnimatedInputBlockTypes.RealTime;
  }

  override animate(scene: Scene): void {
    if (isSceneGameTimePaused(scene)) return;
    this.value = (sceneGameTimeNow(scene, PrecisionDate.Now - frameWorkMs()) - scene.getEngine().startTime) / 1000;
  }
}
