import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { computeOnlyUnsettledPoses, framePoses, heldWorldMatrix } from "./settled-poses";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

/** Boxes under every kind of parent, in a Scene whose frames run Babylon's mesh loop, or ours when `lean`. */
function world(lean: boolean) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  disposers.push(() => engine.dispose());
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  const box = (name: string, parent: TransformNode | null = null) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.parent = parent;
    return mesh;
  };
  const root = new TransformNode("root", scene);
  const boxes = {
    free: box("free"), child: box("child", root), frozen: box("frozen"), under: box("under"), hidden: box("hidden"), flat: box("flat"),
    facing: box("facing"), leaf: box("leaf"),
  };
  boxes.under.parent = boxes.frozen;
  boxes.leaf.parent = boxes.facing;
  boxes.facing.billboardMode = 7;
  boxes.frozen.freezeWorldMatrix();
  if (lean) computeOnlyUnsettledPoses(scene);
  /** What `Scene._renderWithFrameGraph` does with its candidates, and the frame's end. */
  const frame = (during?: () => void) => {
    scene.incrementRenderId();
    const meshes = scene.getActiveMeshCandidates();
    for (let index = 0; index < meshes.length; index++) {
      const mesh = meshes.data[index] as AbstractMesh;
      if (mesh.isBlocked || !mesh.isReady() || !mesh.isEnabled() || mesh.scaling.hasAZeroComponent) continue;
      mesh.computeWorldMatrix();
    }
    during?.();
    const worlds = Object.fromEntries(Object.entries(boxes).map(([name, mesh]) => [name, [...heldWorldMatrix(mesh).m]]));
    scene.onAfterRenderObservable.notifyObservers(scene);
    return worlds;
  };
  return { scene, root, boxes, frame };
}

describe("the frame's mesh loop", () => {
  it("leaves every mesh the world matrix Babylon's loop leaves it", () => {
    const run = (lean: boolean) => {
      const { scene, root, boxes, frame } = world(lean);
      return [
        () => undefined,
        () => { boxes.free.position.x = 3; },
        () => { boxes.free.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), 0.4); },
        () => { boxes.free.rotationQuaternion!.x = 0.2; },
        () => { root.position.y = 5; },
        // Frozen where it is, and what hangs from it with it, until its matrix is replaced.
        () => { boxes.frozen.position.x = 9; },
        () => { boxes.frozen.freezeWorldMatrix(); },
        () => { boxes.frozen.unfreezeWorldMatrix(); boxes.frozen.position.z = 2; },
        () => { boxes.hidden.setEnabled(false); boxes.hidden.position.x = 4; },
        () => { boxes.hidden.setEnabled(true); },
        () => { boxes.flat.scaling.y = 0; boxes.flat.position.x = 6; },
        () => { boxes.flat.scaling.y = 1; },
        () => { boxes.free.parent = root; },
        () => { scene.activeCamera!.position.x = 20; },
        () => { boxes.child.setPivotPoint(new Vector3(1, 2, 3)); },
      ].map((change) => { change(); return frame(); });
    };
    expect(run(true)).toEqual(run(false));
  });

  it("leaves a mesh whose ancestors alone moved all that Babylon's own computation leaves it", () => {
    const state = (mesh: AbstractMesh) => {
      const node = mesh as unknown as { nonUniformScaling: boolean; _getWorldMatrixDeterminant(): number; _childUpdateId: number; _isAbsoluteSynced: boolean };
      return [...heldWorldMatrix(mesh).m, ...mesh.absolutePosition.asArray(), node.nonUniformScaling, node._getWorldMatrixDeterminant(),
        node._childUpdateId, mesh.isSynchronized(), ...mesh.getBoundingInfo().boundingBox.maximumWorld.asArray()];
    };
    const run = (lean: boolean) => {
      const { scene, root, boxes, frame } = world(lean);
      const middle = new TransformNode("middle", scene);
      middle.parent = root;
      boxes.leaf.parent = boxes.free;
      boxes.free.parent = middle;
      boxes.free.position.set(1, 2, 3);
      boxes.free.rotation.y = 0.7;
      boxes.child.scaling.set(1, 2, 3);
      boxes.under.parent = root;
      boxes.under.setPivotPoint(new Vector3(0, 4, 0));
      boxes.hidden.parent = root;
      boxes.hidden.scalingDeterminant = -1;
      const seen: string[] = [];
      boxes.flat.parent = root;
      boxes.flat.onAfterWorldMatrixUpdateObservable.add((mesh) => { seen.push(mesh.name); });
      frame();
      return [
        () => { root.position.x = 4; },
        () => { root.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 1, 0).normalize(), 0.9); },
        () => { root.scaling.set(1, 3, 1); },
        () => { root.scaling.set(-1, 1, 1); },
        () => { middle.position.y = 8; },
        () => { boxes.free.ignoreNonUniformScaling = true; root.scaling.y = 2; },
      ].map((change) => {
        change();
        frame();
        return [...Object.values(boxes).map(state), [...seen]];
      });
    };
    expect(run(true)).toEqual(run(false));
  });

  it("computes only what moved, a parent's descendants included", () => {
    const { scene, root, boxes, frame } = world(true);
    boxes.facing.billboardMode = 0;
    frame();
    frame();
    const computed: string[] = [];
    for (const mesh of scene.meshes) mesh.onAfterWorldMatrixUpdateObservable.add(() => { computed.push(mesh.name); });
    frame();
    expect(computed).toEqual([]);
    root.position.x = 2;
    boxes.free.position.x = 1;
    frame();
    expect(computed).toEqual(["free", "child"]);
  });

  it("vouches for the matrices until the frame ends or a mesh joins, but not for one left out or facing the camera", () => {
    const { scene, boxes, frame } = world(true);
    expect(framePoses(scene)).toBeNull();
    boxes.hidden.setEnabled(false);
    boxes.hidden.position.x = 1;
    const during = vi.fn(() => {
      const poses = framePoses(scene)!;
      expect([...poses.restless].map((mesh) => mesh.name)).toEqual(["hidden", "facing", "leaf"]);
      MeshBuilder.CreateBox("late", {}, scene);
      expect(framePoses(scene)).toBeNull();
    });
    frame(during);
    expect(during).toHaveBeenCalledTimes(1);
    expect(framePoses(scene)).toBeNull();
  });
});
