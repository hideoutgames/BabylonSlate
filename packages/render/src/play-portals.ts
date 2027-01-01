import { Camera } from "@babylonjs/core/Cameras/camera";
import { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import type { CommandMessage } from "@haptic/bridge";
import {
  mapPortalPoint, mapPortalRotation, portalDistance, portalPath, quatRotateVector, type PortalMap, type Vec3,
} from "@haptic/core";
import { PortalTravelerCopies } from "./portal-traveler-copies";
import { scenePortalOpenings, setPortalLinks, setPortalSightReporter, type PortalSightReporter } from "./portals";
import type { SnapshotSceneBinding } from "./snapshot-binding";
import { possessedCameraOf } from "./snapshot-illumination";
import { carrySpringArmLag } from "./snapshot-spring-arms";
import type { SnapshotSampler } from "./snapshot-sync";

type TravelCommand = Extract<CommandMessage, { type: "portalTravel" }>;
type TravelersCommand = Extract<CommandMessage, { type: "portalTravelers" }>;

type SavedCamera = { camera: TargetCamera; position: Vector3; rotationQuaternion: Quaternion | null; rotation: Vector3 };

/**
 * Portals in Play, on the renderer's side of what the game worker decides (`portal-travel.ts` there):
 *
 * - An actor that goes through is drawn going through: its poses between two snapshots, and what trails behind it (a
 *   Spring Arm's lag), are carried along instead of sweeping across the world.
 * - What reaches through an opening shows on both sides (`PortalTravelerCopies`).
 * - The game's camera belongs to the place its actor is in, however far a Spring Arm holds it back. Drawn, it is where
 *   the way from the actor to it leads through the portals between them (`portalPath`): the camera of a character that
 *   just went through looks after it into the portal it left by, until it follows. Only the draw moves it: before each
 *   one it goes there, and after it, back, so the game, the sound and Spring Arms go on in the actor's own place.
 */
export class PlayPortals {
  private readonly scene: Scene;
  private readonly binding: SnapshotSceneBinding;
  private readonly snapshots: SnapshotSampler;
  private readonly before: Observer<Scene>;
  private readonly after: Observer<Scene>;
  private readonly copies: PortalTravelerCopies;
  private middles = new Map<number, Vec3>();
  private view: number | null = null;
  /** The portal each portal was last come out of from, for the actor the camera belongs to. */
  private readonly trail = new Map<string, string>();
  private saved: SavedCamera | null = null;

  /**
   * `beforeCamera` finishes the game camera's own pose for the draw (its shake) before portals move it; `sight` hears
   * which portals into streamed Scenes the view sees.
   */
  constructor(scene: Scene, binding: SnapshotSceneBinding, snapshots: SnapshotSampler, beforeCamera: () => void, sight?: PortalSightReporter) {
    this.scene = scene;
    this.binding = binding;
    this.snapshots = snapshots;
    this.copies = new PortalTravelerCopies(scene, binding);
    if (sight) setPortalSightReporter(scene, sight);
    // First, so everything that asks what the camera sees this frame (captures, occlusion) asks from where it is drawn.
    this.before = scene.onBeforeRenderObservable.add(() => {
      this.copies.update();
      beforeCamera();
      this.moveCamera();
    }, undefined, true);
    // And back before anything else restores what it changed earlier.
    this.after = scene.onAfterRenderObservable.add(() => this.restoreCamera(), undefined, true);
  }

  apply(command: CommandMessage): boolean {
    if (command.type === "portalLinks") setPortalLinks(this.scene, new Map(command.links), new Map(command.streamed));
    else if (command.type === "portalTravelers") this.setTravelers(command);
    else if (command.type === "portalTravel") this.travel(command);
    else return false;
    return true;
  }

  private setTravelers({ view, travelers }: TravelersCommand): void {
    if (view !== this.view) this.trail.clear();
    this.view = view;
    this.middles = new Map(travelers.map(({ slotId, middle: [x, y, z] }) => [slotId, { x, y, z }]));
    this.copies.setTravelers(travelers.filter(({ near }) => near));
  }

  private travel({ frameId, slotId, slots, into, out, rotation: [x, y, z, w], translation: [tx, ty, tz] }: TravelCommand): void {
    const map: PortalMap = { rotation: { x, y, z, w }, translation: { x: tx, y: ty, z: tz } };
    this.snapshots.carry({
      frameId, slotId, slots, map,
      isThrough: (position, rotation) => {
        const portals = scenePortalOpenings(this.scene), exit = portals?.openings[portals.keys.indexOf(out)];
        if (!exit) return true;
        const middle = quatRotateVector(rotation, this.middles.get(slotId) ?? { x: 0, y: 0, z: 0 });
        return portalDistance(exit.frame, { x: position.x + middle.x, y: position.y + middle.y, z: position.z + middle.z }) >= 0;
      },
      onThrough: () => {
        for (const slot of slots) carrySpringArmLag(this.binding, slot, map);
        if (slotId === this.view) this.trail.set(out, into);
        this.copies.traveled(slotId, into, out);
      },
    });
  }

  private moveCamera(): void {
    const { binding, scene } = this, camera = possessedCameraOf(binding);
    if (this.saved || this.view === null || !(camera instanceof TargetCamera) || camera.mode !== Camera.PERSPECTIVE_CAMERA) return;
    if ((scene.frameGraph?.findMainCamera() ?? scene.activeCamera) !== camera) return;
    const root = binding.meshes.get(this.view), portals = root ? scenePortalOpenings(scene) : null;
    if (!root || !portals) return;
    const world = root.computeWorldMatrix(true), turn = root.absoluteRotationQuaternion;
    const middle = quatRotateVector(turn, this.middles.get(this.view) ?? { x: 0, y: 0, z: 0 });
    const from = { x: world.m[12]! + middle.x, y: world.m[13]! + middle.y, z: world.m[14]! + middle.z };
    camera.getViewMatrix(true);
    const at = camera.globalPosition, forward = camera.getForwardRay(1).direction;
    const path = portalPath(from, at, forward, portals.openings, (into) => {
      const cameFrom = this.trail.get(portals.keys[into]!);
      return cameFrom === undefined ? -1 : portals.keys.indexOf(cameFrom);
    });
    if (!path) return;
    this.saved = {
      camera, position: camera.position.clone(), rotationQuaternion: camera.rotationQuaternion?.clone() ?? null, rotation: camera.rotation.clone(),
    };
    const own = camera.rotationQuaternion ?? Quaternion.FromEulerVector(camera.rotation);
    const position = mapPortalPoint(path.map, at), rotation = mapPortalRotation(path.map, own);
    camera.position.set(position.x, position.y, position.z);
    camera.rotationQuaternion = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    camera.getViewMatrix(true);
  }

  private restoreCamera(): void {
    const saved = this.saved;
    this.saved = null;
    if (!saved || saved.camera.isDisposed()) return;
    const { camera } = saved;
    camera.position.copyFrom(saved.position);
    camera.rotationQuaternion = saved.rotationQuaternion as Quaternion;
    camera.rotation.copyFrom(saved.rotation);
    camera.getViewMatrix(true);
  }

  /** Runs `task` with the camera where the game has it. */
  withGameCamera(task: () => void): void {
    const saved = this.saved;
    if (!saved) { task(); return; }
    const { camera } = saved, position = camera.position.clone(), rotation = camera.rotationQuaternion;
    this.restoreCamera();
    try {
      task();
    } finally {
      this.saved = saved;
      camera.position.copyFrom(position);
      camera.rotationQuaternion = rotation;
      camera.getViewMatrix(true);
    }
  }

  dispose(): void {
    this.restoreCamera();
    this.scene.onBeforeRenderObservable.remove(this.before);
    this.scene.onAfterRenderObservable.remove(this.after);
    this.copies.dispose();
  }
}
