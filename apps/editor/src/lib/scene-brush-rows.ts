import type { LandscapeBrush } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";

export type FoliageBrush = { radius: number; density: number; spacing: number; maxSlope: number; alignToNormal: boolean; randomYaw: boolean };

/**
 * Brush rows the Landscape and Foliage Settings windows and the viewport toolbar share, so both
 * edit the same brush with the same names and limits.
 */
export function landscapeBrushRows(brush: LandscapeBrush, set: (next: LandscapeBrush) => void): PropertyRow[] {
  return [
    { id: "radius", label: "Radius", kind: "number", value: brush.radius, min: 0.1, max: 512, onChange: (radius) => set({ ...brush, radius }) },
    { id: "strength", label: "Strength", kind: "number", value: brush.strength, min: 0.01, max: 10, onChange: (strength) => set({ ...brush, strength }) },
    { id: "falloff", label: "Falloff", kind: "slider", value: brush.falloff, min: 0.01, max: 1, step: 0.01, onChange: (falloff) => set({ ...brush, falloff }) },
  ];
}

export function foliageBrushRows(brush: FoliageBrush, set: (next: FoliageBrush) => void): PropertyRow[] {
  return [
    { id: "radius", label: "Radius", kind: "number", value: brush.radius, min: 0.1, max: 128, onChange: (radius) => set({ ...brush, radius }) },
    { id: "density", label: "Density", kind: "number", value: brush.density, min: 0.01, max: 10, description: "Instances per square unit", onChange: (density) => set({ ...brush, density }) },
  ];
}

export function foliagePlacementRows(brush: FoliageBrush, set: (next: FoliageBrush) => void): PropertyRow[] {
  return [
    { id: "spacing", label: "Minimum Spacing", kind: "number", value: brush.spacing, min: 0.05, max: 50, onChange: (spacing) => set({ ...brush, spacing }) },
    { id: "maxSlope", label: "Maximum Slope", kind: "slider", value: brush.maxSlope, min: 0, max: 90, step: 1, onChange: (maxSlope) => set({ ...brush, maxSlope }) },
    { id: "alignToNormal", label: "Align To Surface", kind: "boolean", value: brush.alignToNormal, onChange: (alignToNormal) => set({ ...brush, alignToNormal }) },
    { id: "randomYaw", label: "Random Rotation", kind: "boolean", value: brush.randomYaw, onChange: (randomYaw) => set({ ...brush, randomYaw }) },
  ];
}
