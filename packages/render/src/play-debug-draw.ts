import type { Material } from "@babylonjs/core/Materials/material";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { GreasedLineMeshMaterialType } from "@babylonjs/core/Materials/GreasedLine/greasedLineMaterialInterfaces";
import { CreateGreasedLine } from "@babylonjs/core/Meshes/Builders/greasedLineBuilder";
import type { CommandMessage, DebugDrawCommand } from "@haptic/bridge";
import { eulerDegreesToQuaternion, UNITS_PER_METRE } from "@haptic/core";
import { markPlayDebugOverlay } from "./play-debug-overlay";
import { asNumber } from "./as-number";

/** Debug shapes' fallback sizes are written in metres; world units are centimetres. */
const M = UNITS_PER_METRE;
/** The smallest drawn size (1 cm). */
const MIN_SIZE = 0.01 * M;

export const PLAY_DEBUG_DRAW_PREFIX = "playDebugDraw:";

/** Sphere rings/meridians: two O(segments²) loops rebuilt each tick for duration-0 draws. */
const MAX_SPHERE_SEGMENTS = 64;
/** Cone half-angle and frustum FOV stay below the tangent's pole (90° / 180°). */
const MAX_CONE_ANGLE_DEGREES = 89;
const MIN_FRUSTUM_FOV_DEGREES = 1;
const MAX_FRUSTUM_FOV_DEGREES = 179;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Trig of one sphere size's rings and meridians, plus the points it fills in for each draw. CreateLineSystem copies
 * the coordinates, so a build reuses the points instead of allocating a few hundred (thousands at 64 segments).
 */
type SphereTemplate = {
  cosLon: Float64Array; sinLon: Float64Array; cosLat: Float64Array; sinLat: Float64Array;
  parallels: Vector3[][]; meridians: Vector3[][];
};
const sphereTemplates = new Map<number, SphereTemplate>();

function sphereTemplate(rings: number): SphereTemplate {
  let template = sphereTemplates.get(rings);
  if (template) return template;
  const cosLon = new Float64Array(rings + 1), sinLon = new Float64Array(rings + 1);
  const cosLat = new Float64Array(rings + 1), sinLat = new Float64Array(rings + 1);
  for (let i = 0; i <= rings; i++) {
    const lon = (i / rings) * Math.PI * 2;
    cosLon[i] = Math.cos(lon);
    sinLon[i] = Math.sin(lon);
    const lat = (i / rings) * Math.PI - Math.PI / 2;
    cosLat[i] = Math.cos(lat);
    sinLat[i] = Math.sin(lat);
  }
  const grid = (lines: number) => Array.from({ length: lines }, () => Array.from({ length: rings + 1 }, () => new Vector3()));
  template = { cosLon, sinLon, cosLat, sinLat, parallels: grid(rings - 1), meridians: grid(rings) };
  sphereTemplates.set(rings, template);
  return template;
}

/** Per-line vertex counts: a line system can be rewritten in place for any lines of the same layout. */
const lineLayout = (lines: readonly (readonly Vector3[])[]): string => lines.map((line) => line.length).join();
/** The layout of each line system a controller built. */
const lineLayouts = new WeakMap<AbstractMesh, string>();

type DrawEntry = {
  meshes: AbstractMesh[];
  /** GreasedLine auto-materials; mesh disposal leaves them in the scene. */
  materials: Material[];
  frameId: number | null;
  birthTick: number | null;
  remainingMs: number | null;
  presented: boolean;
};

/** Thin polylines of one draw command, grouped by kind and color. */
type LineBatch = Map<string, { kind: string; color: Color3; lines: Vector3[][] }>;

function asVec3(
  value: unknown,
  fallback: { x: number; y: number; z: number },
): Vector3 {
  if (!value || typeof value !== "object") {
    return new Vector3(fallback.x, fallback.y, fallback.z);
  }
  const record = value as Record<string, unknown>;
  return new Vector3(
    asNumber(record.x, fallback.x),
    asNumber(record.y, fallback.y),
    asNumber(record.z, fallback.z),
  );
}

function asRotator(value: unknown): Quaternion {
  if (!value || typeof value !== "object") {
    return Quaternion.Identity();
  }
  const record = value as Record<string, unknown>;
  const [x, y, z, w] = eulerDegreesToQuaternion([
    asNumber(record.pitch, 0),
    asNumber(record.yaw, 0),
    asNumber(record.roll, 0),
  ]);
  return new Quaternion(x, y, z, w);
}

function asColor(value: unknown): Color3 {
  if (!value || typeof value !== "object") return new Color3(1, 1, 1);
  const record = value as Record<string, unknown>;
  return new Color3(
    asNumber(record.x, 1),
    asNumber(record.y, 1),
    asNumber(record.z, 1),
  );
}

function posePoint(local: Vector3, origin: Vector3, rotation: Quaternion): Vector3 {
  return local.applyRotationQuaternion(rotation).addInPlace(origin);
}

function orthonormalBasis(direction: Vector3): { right: Vector3; up: Vector3 } {
  const axis = direction.lengthSquared() < 1e-8 ? Vector3.Up() : direction.normalize();
  const helper =
    Math.abs(axis.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const right = Vector3.Cross(axis, helper).normalize();
  const up = Vector3.Cross(right, axis).normalize();
  return { right, up };
}

export type PlayDebugDrawController = {
  applyCommand(command: CommandMessage): boolean;
  noteSimTick(tickIndex: number): void;
  dispose(): void;
};

export function createPlayDebugDraw(scene: Scene): PlayDebugDrawController {
  const entries: DrawEntry[] = [];
  /**
   * Line systems of dropped duration-0 draws by layout, hidden, for the next tick's draws to rewrite. What no draw
   * took is disposed by the end of the next render, or when a later tick's draws replace theirs first, so ticks
   * that no render follows keep one tick's line systems at most.
   */
  const spare = new Map<string, LinesMesh[]>();
  let seq = 0;
  let lastSimTick = 0;

  const nextName = (kind: string): string =>
    `${PLAY_DEBUG_DRAW_PREFIX}${kind}:${seq++}`;

  const addPolyline = (
    kind: string,
    points: Vector3[],
    color: Color3,
    lines: LineBatch,
  ): void => {
    if (points.length < 2) return;
    const key = `${kind}|${color.r},${color.g},${color.b}`;
    let group = lines.get(key);
    if (!group) {
      group = { kind, color, lines: [] };
      lines.set(key, group);
    }
    group.lines.push(points);
  };

  // One line system (one mesh, material and draw) per color instead of per
  // segment: duration-0 draws are rebuilt every sim tick.
  const flushLines = (lines: LineBatch, meshes: AbstractMesh[]): void => {
    for (const group of lines.values()) {
      const name = nextName(group.kind);
      const layout = lineLayout(group.lines);
      let mesh = spare.get(layout)?.pop();
      if (mesh && !mesh.isDisposed()) {
        // Rewrite its positions instead of building a mesh, material and buffers for what the last tick's drop disposes.
        CreateLineSystem(name, { lines: group.lines, instance: mesh }, scene);
        mesh.name = mesh.id = name;
        mesh.setEnabled(true);
      } else {
        mesh = CreateLineSystem(name, { lines: group.lines, updatable: true }, scene);
        lineLayouts.set(mesh, layout);
        markPlayDebugOverlay(mesh);
      }
      mesh.color = group.color;
      meshes.push(mesh);
    }
  };

  const addClosed = (
    kind: string,
    points: Vector3[],
    color: Color3,
    lines: LineBatch,
  ): void => {
    if (points.length < 2) return;
    addPolyline(kind, [...points, points[0]!.clone()], color, lines);
  };

  const addCircle = (
    kind: string,
    origin: Vector3,
    radius: number,
    rotation: Quaternion,
    segments: number,
    color: Color3,
    lines: LineBatch,
  ): Vector3[] => {
    const count = Math.max(3, Math.round(segments));
    const points: Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      points.push(
        posePoint(
          new Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, 0),
          origin,
          rotation,
        ),
      );
    }
    addClosed(kind, points, color, lines);
    return points;
  };

  const addBox = (
    center: Vector3,
    extent: Vector3,
    rotation: Quaternion,
    color: Color3,
    lines: LineBatch,
  ): void => {
    const corners: Vector3[] = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          corners.push(
            posePoint(
              new Vector3(sx * extent.x, sy * extent.y, sz * extent.z),
              center,
              rotation,
            ),
          );
        }
      }
    }
    const edges: Array<[number, number]> = [
      [0, 1],
      [1, 3],
      [3, 2],
      [2, 0],
      [4, 5],
      [5, 7],
      [7, 6],
      [6, 4],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ];
    for (const [a, b] of edges) {
      addPolyline("box", [corners[a]!, corners[b]!], color, lines);
    }
  };

  const addSphere = (
    center: Vector3,
    radius: number,
    segments: number,
    color: Color3,
    lines: LineBatch,
  ): void => {
    const rings = clamp(Math.round(segments), 4, MAX_SPHERE_SEGMENTS);
    const { cosLon, sinLon, cosLat, sinLat, parallels, meridians } = sphereTemplate(rings);
    for (let i = 1; i < rings; i++) {
      const y = sinLat[i]! * radius;
      const ringRadius = cosLat[i]! * radius;
      const points = parallels[i - 1]!;
      for (let j = 0; j <= rings; j++) {
        points[j]!.set(center.x + cosLon[j]! * ringRadius, center.y + y, center.z + sinLon[j]! * ringRadius);
      }
      addPolyline("sphere", points, color, lines);
    }
    for (let i = 0; i < rings; i++) {
      const points = meridians[i]!;
      for (let j = 0; j <= rings; j++) {
        const ringRadius = cosLat[j]! * radius;
        const y = sinLat[j]! * radius;
        points[j]!.set(center.x + cosLon[i]! * ringRadius, center.y + y, center.z + sinLon[i]! * ringRadius);
      }
      addPolyline("sphere", points, color, lines);
    }
  };

  const addLine = (
    command: DebugDrawCommand,
    meshes: AbstractMesh[],
    materials: Material[],
    lines: LineBatch,
  ): void => {
    const start = asVec3(command.start, { x: 0, y: 0, z: 0 });
    const end = asVec3(command.end, { x: M, y: 0, z: 0 });
    const color = asColor(command.color);
    const thickness = asNumber(command.thickness, 1);
    if (thickness > 1) {
      try {
        const mesh = CreateGreasedLine(
          nextName("line"),
          { points: [start, end] },
          // The simple material is unlit, so a light change never recompiles a debug line.
          { width: thickness, color, createAndAssignMaterial: true, materialType: GreasedLineMeshMaterialType.MATERIAL_TYPE_SIMPLE },
          scene,
        );
        if (mesh.material) materials.push(mesh.material);
        markPlayDebugOverlay(mesh);
        meshes.push(mesh);
        return;
      } catch {
        // NullEngine / missing plugins fall back to a thin line.
      }
    }
    addPolyline("line", [start, end], color, lines);
  };

  const addPoint = (command: DebugDrawCommand, lines: LineBatch): void => {
    const position = asVec3(command.position, { x: 0, y: 0, z: 0 });
    const size = Math.max(MIN_SIZE, asNumber(command.size, 0.1 * M));
    const color = asColor(command.color);
    const half = size / 2;
    addPolyline(
      "point",
      [
        position.add(new Vector3(-half, 0, 0)),
        position.add(new Vector3(half, 0, 0)),
      ],
      color,
      lines,
    );
    addPolyline(
      "point",
      [
        position.add(new Vector3(0, -half, 0)),
        position.add(new Vector3(0, half, 0)),
      ],
      color,
      lines,
    );
    addPolyline(
      "point",
      [
        position.add(new Vector3(0, 0, -half)),
        position.add(new Vector3(0, 0, half)),
      ],
      color,
      lines,
    );
  };

  const addCone = (command: DebugDrawCommand, lines: LineBatch): void => {
    const origin = asVec3(command.origin, { x: 0, y: 0, z: 0 });
    const direction = asVec3(command.direction, { x: 0, y: 1, z: 0 });
    const length = Math.max(MIN_SIZE, asNumber(command.length, 1 * M));
    const angle = (clamp(asNumber(command.angle, 30), 0, MAX_CONE_ANGLE_DEGREES) * Math.PI) / 180;
    const color = asColor(command.color);
    const axis =
      direction.lengthSquared() < 1e-8
        ? new Vector3(0, 1, 0)
        : direction.normalize();
    const base = origin.add(axis.scale(length));
    const radius = length * Math.tan(angle);
    const { right, up } = orthonormalBasis(axis);
    const segments = 12;
    const rim: Vector3[] = [];
    for (let i = 0; i < segments; i++) {
      const t = (i / segments) * Math.PI * 2;
      rim.push(
        base.add(right.scale(Math.cos(t) * radius)).add(up.scale(Math.sin(t) * radius)),
      );
    }
    addClosed("cone", rim, color, lines);
    for (const point of rim) {
      addPolyline("cone", [origin.clone(), point], color, lines);
    }
  };

  const addCylinder = (
    command: DebugDrawCommand,
    lines: LineBatch,
  ): void => {
    const start = asVec3(command.start, { x: 0, y: 0, z: 0 });
    const end = asVec3(command.end, { x: 0, y: M, z: 0 });
    const radius = Math.max(MIN_SIZE, asNumber(command.radius, 0.25 * M));
    const color = asColor(command.color);
    const axis = end.subtract(start);
    const { right, up } = orthonormalBasis(axis);
    const segments = 12;
    const bottom: Vector3[] = [];
    const top: Vector3[] = [];
    for (let i = 0; i < segments; i++) {
      const t = (i / segments) * Math.PI * 2;
      const offset = right.scale(Math.cos(t) * radius).add(up.scale(Math.sin(t) * radius));
      bottom.push(start.add(offset));
      top.push(end.add(offset));
    }
    addClosed("cylinder", bottom, color, lines);
    addClosed("cylinder", top, color, lines);
    for (let i = 0; i < segments; i += 3) {
      addPolyline("cylinder", [bottom[i]!, top[i]!], color, lines);
    }
  };

  const addArrow = (command: DebugDrawCommand, lines: LineBatch): void => {
    const start = asVec3(command.start, { x: 0, y: 0, z: 0 });
    const end = asVec3(command.end, { x: 0, y: M, z: 0 });
    const size = Math.max(MIN_SIZE, asNumber(command.size, 0.2 * M));
    const color = asColor(command.color);
    addPolyline("arrow", [start, end], color, lines);
    const axis = end.subtract(start);
    if (axis.lengthSquared() < 1e-8) return;
    const dir = axis.normalize();
    const { right, up } = orthonormalBasis(dir);
    const neck = end.subtract(dir.scale(size));
    addPolyline("arrow", [end, neck.add(right.scale(size * 0.4))], color, lines);
    addPolyline("arrow", [end, neck.subtract(right.scale(size * 0.4))], color, lines);
    addPolyline("arrow", [end, neck.add(up.scale(size * 0.4))], color, lines);
    addPolyline("arrow", [end, neck.subtract(up.scale(size * 0.4))], color, lines);
  };

  const addFrustum = (
    command: DebugDrawCommand,
    lines: LineBatch,
  ): void => {
    const origin = asVec3(command.origin, { x: 0, y: 0, z: 0 });
    const rotation = asRotator(command.rotation);
    const near = Math.max(MIN_SIZE, asNumber(command.near, 0.1 * M));
    const far = Math.max(near + MIN_SIZE, asNumber(command.far, 10 * M));
    const fov = (clamp(asNumber(command.fov, 90), MIN_FRUSTUM_FOV_DEGREES, MAX_FRUSTUM_FOV_DEGREES) * Math.PI) / 180;
    const aspect = Math.max(0.01, asNumber(command.aspect, 16 / 9));
    const tan = Math.tan(fov / 2);
    const nearH = tan * near;
    const farH = tan * far;
    const nearW = nearH * aspect;
    const farW = farH * aspect;
    const local = [
      new Vector3(-nearW, -nearH, near),
      new Vector3(nearW, -nearH, near),
      new Vector3(nearW, nearH, near),
      new Vector3(-nearW, nearH, near),
      new Vector3(-farW, -farH, far),
      new Vector3(farW, -farH, far),
      new Vector3(farW, farH, far),
      new Vector3(-farW, farH, far),
    ].map((point) => posePoint(point, origin, rotation));
    const edges: Array<[number, number]> = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 4],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ];
    const color = asColor(command.color);
    for (const [a, b] of edges) {
      addPolyline("frustum", [local[a]!, local[b]!], color, lines);
    }
  };

  const addCoordinateSystem = (
    command: DebugDrawCommand,
    lines: LineBatch,
  ): void => {
    const origin = asVec3(command.origin, { x: 0, y: 0, z: 0 });
    const rotation = asRotator(command.rotation);
    const scale = Math.max(MIN_SIZE, asNumber(command.scale, 1 * M));
    const axes: Array<{ local: Vector3; color: Color3 }> = [
      { local: new Vector3(scale, 0, 0), color: new Color3(1, 0.15, 0.15) },
      { local: new Vector3(0, scale, 0), color: new Color3(0.15, 1, 0.2) },
      { local: new Vector3(0, 0, scale), color: new Color3(0.2, 0.4, 1) },
    ];
    for (const axis of axes) {
      addPolyline(
        "coordinateSystem",
        [origin.clone(), posePoint(axis.local, origin.clone(), rotation)],
        axis.color,
        lines,
      );
    }
  };

  /** `replace` runs once the command turns out to draw something, before its lines are built. */
  const build = (
    command: DebugDrawCommand,
    replace: () => void,
  ): { meshes: AbstractMesh[]; materials: Material[] } => {
    const meshes: AbstractMesh[] = [];
    const materials: Material[] = [];
    const lines: LineBatch = new Map();
    switch (command.kind) {
      case "line":
        addLine(command, meshes, materials, lines);
        break;
      case "point":
        addPoint(command, lines);
        break;
      case "box":
        addBox(
          asVec3(command.center, { x: 0, y: 0, z: 0 }),
          asVec3(command.extent, { x: 0.5 * M, y: 0.5 * M, z: 0.5 * M }),
          asRotator(command.rotation),
          asColor(command.color),
          lines,
        );
        break;
      case "sphere":
        addSphere(
          asVec3(command.center, { x: 0, y: 0, z: 0 }),
          Math.max(MIN_SIZE, asNumber(command.radius, 0.5 * M)),
          asNumber(command.segments, 12),
          asColor(command.color),
          lines,
        );
        break;
      case "circle":
        addCircle(
          "circle",
          asVec3(command.center, { x: 0, y: 0, z: 0 }),
          Math.max(MIN_SIZE, asNumber(command.radius, 0.5 * M)),
          asRotator(command.rotation),
          24,
          asColor(command.color),
          lines,
        );
        break;
      case "rectangle": {
        const center = asVec3(command.center, { x: 0, y: 0, z: 0 });
        const rotation = asRotator(command.rotation);
        const halfW = asNumber(command.width, 1 * M) / 2;
        const halfH = asNumber(command.height, 1 * M) / 2;
        const corners = [
          posePoint(new Vector3(-halfW, -halfH, 0), center, rotation),
          posePoint(new Vector3(halfW, -halfH, 0), center, rotation),
          posePoint(new Vector3(halfW, halfH, 0), center, rotation),
          posePoint(new Vector3(-halfW, halfH, 0), center, rotation),
        ];
        addClosed("rectangle", corners, asColor(command.color), lines);
        break;
      }
      case "square": {
        const center = asVec3(command.center, { x: 0, y: 0, z: 0 });
        const rotation = asRotator(command.rotation);
        const half = asNumber(command.size, 1 * M) / 2;
        const corners = [
          posePoint(new Vector3(-half, -half, 0), center, rotation),
          posePoint(new Vector3(half, -half, 0), center, rotation),
          posePoint(new Vector3(half, half, 0), center, rotation),
          posePoint(new Vector3(-half, half, 0), center, rotation),
        ];
        addClosed("square", corners, asColor(command.color), lines);
        break;
      }
      case "cone":
        addCone(command, lines);
        break;
      case "cylinder":
        addCylinder(command, lines);
        break;
      case "arrow":
        addArrow(command, lines);
        break;
      case "frustum":
        addFrustum(command, lines);
        break;
      case "coordinateSystem":
        addCoordinateSystem(command, lines);
        break;
      default:
        break;
    }
    if (lines.size > 0 || meshes.length > 0) replace();
    flushLines(lines, meshes);
    return { meshes, materials };
  };

  const drop = (entry: DrawEntry): void => {
    for (const mesh of entry.meshes) mesh.dispose();
    for (const material of entry.materials) material.dispose();
    entry.meshes.length = 0;
    entry.materials.length = 0;
  };

  /** Drops a duration-0 draw but keeps its line systems, hidden, for the next tick's draws. */
  const retire = (entry: DrawEntry): void => {
    entry.meshes = entry.meshes.filter((mesh) => {
      const layout = lineLayouts.get(mesh);
      if (layout === undefined || mesh.isDisposed()) return true;
      mesh.setEnabled(false);
      const pool = spare.get(layout);
      if (pool) pool.push(mesh as LinesMesh);
      else spare.set(layout, [mesh as LinesMesh]);
      return false;
    });
    drop(entry);
  };

  const disposeSpare = (): void => {
    if (!spare.size) return;
    for (const pool of spare.values()) for (const mesh of pool) mesh.dispose();
    spare.clear();
  };

  const dropExpiredSimDraws = (assignBirth: boolean): void => {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (entry.remainingMs != null) continue;
      if (entry.birthTick == null) {
        if (assignBirth) entry.birthTick = lastSimTick;
        continue;
      }
      if (!entry.presented || entry.birthTick >= lastSimTick) continue;
      retire(entry);
      entries.splice(i, 1);
    }
  };

  /** Null until the first debug draw: a Play that draws none runs nothing of this after a frame or a tick. */
  let observer: Observer<Scene> | null = null;
  const afterRender = (): void => {
    disposeSpare();
    const dt = scene.getEngine().getDeltaTime();
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      entry.presented = true;
      if (entry.remainingMs != null) {
        entry.remainingMs -= dt;
        if (entry.remainingMs > 0) continue;
        drop(entry);
        entries.splice(i, 1);
      }
    }
    dropExpiredSimDraws(false);
  };

  return {
    applyCommand(command) {
      if (command.type !== "debugDraw") return false;
      observer ??= scene.onAfterRenderObservable.add(afterRender);
      const duration = asNumber(command.duration, 0);
      const frameId =
        typeof command.frameId === "number" && Number.isFinite(command.frameId)
          ? command.frameId
          : null;
      // A new runtime tick replaces the previous duration-0 draws; draws from
      // the same tick (e.g. a Line Trace line and its hit marker) accumulate.
      const { meshes, materials } = build(command, () => {
        if (duration > 0) return;
        let replacing = false;
        for (let i = entries.length - 1; i >= 0; i--) {
          const entry = entries[i]!;
          if (entry.remainingMs != null) continue;
          if (frameId != null && entry.frameId === frameId) continue;
          // What the replaced draws did not take of the draws before them is of no use to this tick.
          if (!replacing) disposeSpare();
          replacing = true;
          retire(entry);
          entries.splice(i, 1);
        }
      });
      if (meshes.length === 0) return true;
      entries.push({
        meshes,
        materials,
        frameId,
        birthTick: null,
        remainingMs: duration > 0 ? duration * 1000 : null,
        presented: false,
      });
      return true;
    },
    noteSimTick(tickIndex) {
      lastSimTick = tickIndex;
      if (observer) dropExpiredSimDraws(true);
    },
    dispose() {
      scene.onAfterRenderObservable.remove(observer);
      disposeSpare();
      for (const entry of entries) drop(entry);
      entries.length = 0;
    },
  };
}
