import { parseJoystick2DProperties } from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import { hasLayerVisibility, layerVisibilityDrawn } from "./scene-layer-visibility";
import { layerElementTurnedOff } from "./scene-layer-turned-off";
import type { OwnerAdmission } from "./owner-admission";

/** The read-only `Movement Vector 2D` variable of a 2D Joystick. */
export const JOYSTICK_2D_VECTOR_KEY = "movementVector2D";

/** This tick's resolved value of a touch control (`InputResolver.touchAxis`). */
export interface Joystick2DAxisSource {
  touchAxis(controlId: string): number;
}

interface JoystickEntry {
  actor: Actor;
  component: ActorComponent;
}

/** The control a joystick drives, as `parseJoystick2DProperties` reads it. */
function control(value: unknown, axis: "horizontalControl" | "verticalControl"): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  return parseJoystick2DProperties({})[axis];
}

function shown(object: Actor | ActorComponent): boolean {
  // Its Visibility counts at once; what its holders' does reaches `visible` with its layout.
  return !object.destroyed && object.getVariable("visible") !== false && (!hasLayerVisibility(object) || layerVisibilityDrawn(object));
}

/**
 * Publishes each live 2D Joystick's `movementVector2D` once per tick, after
 * input resolves and before any actor or Scene Layer script ticks, so Event
 * Tick reads the stick of the tick whose Input Axis values it also reads.
 *
 * The stick's value is the pair of its Horizontal and Vertical Axis touch
 * controls: the renderer already clamped the travel to the base and remapped
 * the Dead Zone (`joystick2DValue`), and a release, cancel or lost capture
 * sends them back to zero. A disabled (also by a 2D Button that holds it), hidden or unloaded joystick reads zero.
 * Script-visible vectors are immutable values (readers may keep the object),
 * so a changed value is a new object and an unchanged one allocates nothing.
 */
export class Joystick2DVectors {
  private readonly world: World;
  private readonly admission: Pick<OwnerAdmission, "canTickActor">;
  private entries: JoystickEntry[] = [];
  private revision = -1;

  constructor(world: World, admission: Pick<OwnerAdmission, "canTickActor">) {
    this.world = world;
    this.admission = admission;
  }

  tick(input: Joystick2DAxisSource): void {
    for (const { actor, component } of this.joysticks()) {
      let x = 0, y = 0;
      if (shown(component) && component.getVariable("enabled") !== false && !layerElementTurnedOff(component) && shown(actor) &&
        this.admission.canTickActor(actor, true)) {
        x = input.touchAxis(control(component.getVariable("horizontalControl"), "horizontalControl"));
        y = input.touchAxis(control(component.getVariable("verticalControl"), "verticalControl"));
        // Two sticks may share a control; the vector stays inside the unit circle.
        const length = Math.hypot(x, y);
        if (length > 1) { x /= length; y /= length; }
        if (!Number.isFinite(x) || !Number.isFinite(y)) x = y = 0;
      }
      const live = component.getVariable(JOYSTICK_2D_VECTOR_KEY) as { x?: unknown; y?: unknown } | null | undefined;
      if (typeof live !== "object" || live === null || !Object.is(live.x, x) || !Object.is(live.y, y)) {
        component.setVariable(JOYSTICK_2D_VECTOR_KEY, { x, y });
      }
    }
  }

  /** Joystick components change only with the Scene Layers' structure, so the actor walk reruns only then. */
  private joysticks(): readonly JoystickEntry[] {
    const revision = this.world.layerStructureRevision;
    if (revision === this.revision) return this.entries;
    const entries: JoystickEntry[] = [];
    for (const actor of this.world.getActors()) {
      if (!actor.sceneLayerId) continue;
      for (const component of actor.components) {
        if (component.classId === "2DJoystickComponent" && !component.destroyed) entries.push({ actor, component });
      }
    }
    this.entries = entries;
    this.revision = revision;
    return entries;
  }
}
