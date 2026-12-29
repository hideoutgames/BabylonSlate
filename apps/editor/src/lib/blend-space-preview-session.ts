import {
  ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE,
  ANIM_POSE_BLEND_SPACE_PLAYER_TYPE,
  ANIM_POSE_OUTPUT_NODE_ID,
  createDefaultAnimGraph,
  evaluateAnimGraph,
  type AnimEvalState,
  type AnimGraphDimension,
  type AnimGraphDocument,
  type BlendSpaceNodeData,
} from "@haptic/anim-graph";
import { PreviewSession, type PreviewPlayback } from "./preview-session";

const PLAYER_ID = "blend-space";

export interface BlendSpacePreviewSnapshot extends PreviewPlayback {
  readonly state: AnimEvalState | null;
}

/** A one-state graph whose state is the (Sprite) Blend Space Player, as the evaluator plays it in a game. */
function previewGraph(blendSpace: BlendSpaceNodeData, dimension: AnimGraphDimension): AnimGraphDocument {
  const base = createDefaultAnimGraph("Blend Space Preview", { dimension });
  const playerType = dimension === "3d" ? ANIM_POSE_BLEND_SPACE_PLAYER_TYPE : ANIM_FRAME_SPRITE_BLEND_SPACE_PLAYER_TYPE;
  const outputType = dimension === "3d" ? "anim.pose.output" : "anim.frame.output";
  return {
    ...base,
    stateMachine: {
      entryStateId: "preview",
      transitions: [],
      states: [{
        id: "preview",
        name: "Preview",
        position: { x: 0, y: 0 },
        stateGraph: {
          nodes: [
            { id: PLAYER_ID, type: playerType, position: { x: 0, y: 0 }, data: { assetGuid: "preview", blendSpace } },
            { id: ANIM_POSE_OUTPUT_NODE_ID, type: outputType, position: { x: 300, y: 0 }, data: { __protected: true } },
          ],
          edges: [{
            id: "preview-output",
            source: PLAYER_ID,
            sourceHandle: "pose",
            target: ANIM_POSE_OUTPUT_NODE_ID,
            targetHandle: dimension === "3d" ? "pose" : "frame",
          }],
        },
      }],
    },
  };
}

/**
 * The Blend Space editor's Preview: the Blend Space played by the game's evaluator at the Grid's preview point, so
 * weights, time sync and smoothing look as they will in a game.
 */
export class BlendSpacePreviewSession extends PreviewSession<BlendSpacePreviewSnapshot> {
  private doc: AnimGraphDocument;
  private point = { x: 0, y: 0 };
  private readonly dimension: AnimGraphDimension;

  constructor(dimension: AnimGraphDimension = "3d") {
    super({ state: null, playing: true, speed: 1 });
    this.dimension = dimension;
    this.doc = previewGraph({ axes: [], samples: [] }, dimension);
  }

  /** A new Blend Space keeps the playing phase. */
  setBlendSpace(blendSpace: BlendSpaceNodeData): void {
    this.changes += 1;
    this.doc = previewGraph(blendSpace, this.dimension);
    this.tick(0);
  }

  setPoint(point: { x: number; y: number }): void {
    if (point.x === this.point.x && point.y === this.point.y) return;
    this.changes += 1;
    this.point = point;
    this.tick(0);
  }

  tick(dtSeconds: number): void {
    const point = this.point;
    const state = evaluateAnimGraph(this.doc, this.snapshot.state, dtSeconds, {
      poseData: () => ({ [PLAYER_ID]: { x: point.x, y: point.y } }),
    });
    this.publish({ state });
  }

  getState = (): AnimEvalState | null => this.snapshot.state;

  /** The Animation Events the latest evaluation fired, which the Preview flashes. */
  firedEvents = (): AnimEvalState["events"] => this.snapshot.state?.events;
}
