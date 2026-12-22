import { UNITS_PER_METRE } from "@haptic/core";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { Scene } from "@babylonjs/core/scene";
import type { CommandMessage, DebugNavAgent } from "@haptic/bridge";
import { createText3DMesh } from "./text3d-mesh";
import { markPlayDebugOverlay } from "./play-debug-overlay";

const PREFIX = "playConsoleViz:nav:";
const PATH_COLOR = new Color3(0.2, 0.85, 1);
const AGENT_COLOR = new Color3(0.4, 1, 0.45);
type Point = { x: number; y: number; z: number };
type Slot = { mesh: Mesh; key: string };
/**
 * Labels show speed in metres per second, rounded to this step (0.5 m/s), so crowd jitter and steady acceleration do
 * not remesh every update.
 */
const LABEL_SPEED_STEP = 0.5 * UNITS_PER_METRE;

function vector(point: Point): Vector3 {
  return new Vector3(point.x, point.y, point.z);
}

/** Live crowd geometry stays separate from the authored navmesh overlay. */
export function createPlayNavigationOverlay(scene: Scene): {
  applyCommand(command: CommandMessage): boolean;
  dispose(): void;
} {
  let showPathfinding = false;
  let showAgents = false;
  let agents: readonly DebugNavAgent[] = [];
  let plane: "xz" | "xy" = "xz";
  const slots = new Map<string, Slot>();

  const remove = (name: string, slot: Slot) => {
    slot.mesh.dispose(false, true);
    slots.delete(name);
  };

  const syncLines = (name: string, lines: Vector3[][], color: Color3, seen: Set<string>) => {
    if (lines.length === 0) return;
    seen.add(name);
    // Babylon updates a line system in place when its vertex layout is stable.
    const key = lines.map((line) => line.length).join(":");
    const prior = slots.get(name);
    if (prior && prior.key !== key) remove(name, prior);
    const instance = slots.get(name)?.mesh as LinesMesh | undefined;
    const mesh = CreateLineSystem(name, { lines, updatable: true, instance }, scene);
    mesh.color = color;
    markPlayDebugOverlay(mesh);
    slots.set(name, { mesh, key });
  };

  const sync = () => {
    const seen = new Set<string>();
    for (const agent of agents) {
      const name = `${PREFIX}${agent.actorGuid}:`;
      const position = vector(agent.position);
      if ((showPathfinding || showAgents) && agent.target) {
        const points = [agent.position, ...agent.path].map(vector);
        const lift = plane === "xz" ? new Vector3(0, 0.05, 0) : new Vector3(0, 0, -0.05);
        syncLines(`${name}path`, points.length > 1 ? [points.map((point) => point.add(lift))] : [], PATH_COLOR, seen);
        const markers: Vector3[][] = [];
        for (const point of [...agent.path, agent.target]) {
          const center = vector(point).add(lift);
          const across = new Vector3(0.12, 0, 0);
          const along = plane === "xz" ? new Vector3(0, 0, 0.12) : new Vector3(0, 0.12, 0);
          markers.push([center.subtract(across), center.add(across)], [center.subtract(along), center.add(along)]);
        }
        syncLines(`${name}markers`, markers, PATH_COLOR, seen);
      }
      if (!showAgents) continue;

      // Crowd radius is a footprint. On the X/Z plane the cylinder starts at the feet;
      // on the X/Y plane the planar footprint is the agent's navigation bound.
      const rings: Vector3[][] = [];
      const ringCount = plane === "xz" ? 2 : 1;
      for (let ring = 0; ring < ringCount; ring++) {
        const points: Vector3[] = [];
        for (let index = 0; index <= 24; index++) {
          const angle = (index / 24) * Math.PI * 2;
          const x = Math.cos(angle) * agent.radius;
          const side = Math.sin(angle) * agent.radius;
          points.push(plane === "xz"
            ? new Vector3(x, (ring - 0.5) * agent.height, side)
            : new Vector3(x, side, 0));
        }
        rings.push(points);
      }
      if (plane === "xz") {
        for (let index = 0; index < 4; index++) {
          const angle = index * Math.PI / 2;
          const x = Math.cos(angle) * agent.radius;
          const z = Math.sin(angle) * agent.radius;
          rings.push([new Vector3(x, -agent.height / 2, z), new Vector3(x, agent.height / 2, z)]);
        }
      }
      syncLines(`${name}bounds`, rings, AGENT_COLOR, seen);
      slots.get(`${name}bounds`)!.mesh.position.copyFrom(position);
      if (plane === "xz") slots.get(`${name}bounds`)!.mesh.position.y += agent.height / 2;
      const velocityOrigin = position.add(plane === "xz" ? new Vector3(0, 0.1 * UNITS_PER_METRE, 0) : new Vector3(0, 0, -0.1 * UNITS_PER_METRE));
      syncLines(`${name}velocity`, [[velocityOrigin, velocityOrigin.add(vector(agent.velocity))]], AGENT_COLOR, seen);

      const labelName = `${name}label`;
      seen.add(labelName);
      let label = slots.get(labelName);
      const measured = Math.hypot(agent.velocity.x, agent.velocity.y, agent.velocity.z);
      const speed = Math.round(measured / LABEL_SPEED_STEP) * LABEL_SPEED_STEP;
      const text = `${agent.actorName.slice(0, 48)} (${agent.actorGuid.slice(0, 8)})\n${agent.state} - ${(speed / UNITS_PER_METRE).toFixed(1)} m/s`;
      if (label && label.key !== text) {
        remove(labelName, label);
        label = undefined;
      }
      if (!label) {
        const mesh = createText3DMesh(scene, labelName, {
          text, size: 0.22 * UNITS_PER_METRE, alignment: "center", color: [0.75, 1, 0.8],
        });
        mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
        markPlayDebugOverlay(mesh);
        mesh.metadata = { ...mesh.metadata, label: text };
        label = { mesh, key: text };
        slots.set(labelName, label);
      }
      label.mesh.position.copyFrom(position);
      label.mesh.position.y += (plane === "xz" ? agent.height : agent.radius) + 0.3 * UNITS_PER_METRE;
    }
    for (const [name, slot] of slots) {
      if (!seen.has(name)) remove(name, slot);
    }
  };

  return {
    applyCommand(command) {
      if (command.type === "setShowPathfinding") {
        showPathfinding = command.enabled;
      } else if (command.type === "setShowNavAgent") {
        showAgents = command.enabled;
      } else if (command.type === "debugNavigation") {
        agents = command.agents;
        plane = command.plane;
      } else {
        return false;
      }
      sync();
      return true;
    },
    dispose() {
      agents = [];
      for (const [name, slot] of slots) remove(name, slot);
    },
  };
}
