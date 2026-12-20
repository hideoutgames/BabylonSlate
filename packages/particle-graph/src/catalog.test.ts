import { describe, expect, it } from "vitest";
import {
  PARTICLE_ANGLE_UNIT_OPTIONS,
  PARTICLE_CATALOG,
  PARTICLE_CONDITION_TESTS,
  PARTICLE_RANDOM_LOCKS,
  PARTICLE_VALUE_TYPE_OPTIONS,
  isParticleSpineRole,
  particleNodeDefinitionFor,
} from "./catalog";
import { newParticleNodeProperties } from "./document";

/** Title Case words (short prepositions and conjunctions in lowercase), optionally ending in one parenthesized unit word: "Angle (Degrees)". */
const TITLE_CASE = /^[A-Z0-9][A-Za-z0-9]*( [A-Z0-9][A-Za-z0-9]*| (?:to|by|of|at|for|per|via|as|in|on|and|or))*( \([A-Z][A-Za-z0-9]*\))?$/;
const PIN_WIDTH: Record<string, number> = {
  generic: 1,
  float: 1,
  vec2: 2,
  vec3: 3,
  color: 4,
  particle: 0,
};
const RADIAL_SHAPES = new Set(["shape.sphere", "shape.cone", "shape.cylinder"]);

describe("particle node catalog", () => {
  it("uses Title Case for titles, categories, pin names and option labels", () => {
    for (const definition of PARTICLE_CATALOG) {
      expect(definition.title).toMatch(TITLE_CASE);
      expect(definition.category).toMatch(TITLE_CASE);
      for (const pin of [...definition.inputs, ...definition.outputs]) {
        expect(pin.name).toMatch(TITLE_CASE);
      }
    }
    for (const option of [...PARTICLE_CONDITION_TESTS, ...PARTICLE_RANDOM_LOCKS, ...PARTICLE_VALUE_TYPE_OPTIONS, ...PARTICLE_ANGLE_UNIT_OPTIONS]) {
      expect(option.label).toMatch(TITLE_CASE);
    }
  });

  it("gives every node a unique type and unique pin ids across inputs and outputs", () => {
    expect(new Set(PARTICLE_CATALOG.map((definition) => definition.type)).size).toBe(
      PARTICLE_CATALOG.length,
    );
    for (const definition of PARTICLE_CATALOG) {
      const ids = [...definition.inputs, ...definition.outputs].map((pin) => pin.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("sizes every default to its pin type", () => {
    for (const definition of PARTICLE_CATALOG) {
      for (const pin of definition.inputs) {
        if (!pin.defaultValue) continue;
        expect(pin.defaultValue, `${definition.type}.${pin.id}`).toHaveLength(
          PIN_WIDTH[pin.type.kind]!,
        );
      }
    }
  });

  it("never names a node property like an input pin, which graph-ui reads as a pin default", () => {
    for (const definition of PARTICLE_CATALOG) {
      const keys = Object.keys(newParticleNodeProperties(definition.type));
      for (const pin of definition.inputs) {
        expect(keys, definition.type).not.toContain(pin.id);
        expect(keys, definition.type).not.toContain(pin.name);
      }
    }
  });

  it("gives every input a default or makes it required, so Babylon never sees an empty non-optional port", () => {
    for (const definition of PARTICLE_CATALOG) {
      // Reroutes are collapsed before lowering; Babylon never sees one.
      if (definition.type === "utility.reroute") continue;
      for (const pin of definition.inputs) {
        const directedPair =
          RADIAL_SHAPES.has(definition.type) && (pin.id === "direction1" || pin.id === "direction2");
        if (directedPair) {
          // Unset directions keep Babylon's radial emission.
          expect(pin.defaultValue).toBeUndefined();
          continue;
        }
        expect(pin.required === true || pin.defaultValue !== undefined, `${definition.type}.${pin.id}`).toBe(true);
      }
    }
  });

  it("puts the Particle pins first on every spine node so the spine runs straight", () => {
    for (const definition of PARTICLE_CATALOG) {
      if (!isParticleSpineRole(definition.role)) {
        expect([...definition.inputs, ...definition.outputs].some((pin) => pin.type.kind === "particle")).toBe(false);
        continue;
      }
      if (definition.role !== "create") expect(definition.inputs[0]?.type.kind).toBe("particle");
      if (definition.role !== "output") expect(definition.outputs.map((pin) => pin.type.kind)).toEqual(["particle"]);
    }
  });

  it("keeps unwired Reciprocal and Logarithm finite", () => {
    for (const type of ["math.reciprocal", "math.log"]) {
      expect(PARTICLE_CATALOG.find((definition) => definition.type === type)!.inputs[0]!.defaultValue![0], type).toBeGreaterThan(0);
    }
  });

  it("keeps Color out of the math nodes Babylon breaks on Color4", () => {
    for (const type of ["math.divide", "math.max", "math.clamp", "math.step", "math.smoothstep"]) {
      const pin = PARTICLE_CATALOG.find((definition) => definition.type === type)!.inputs[0]!;
      expect(pin.type.kind === "generic" && pin.type.accepts, type).toEqual(["float", "vec2", "vec3"]);
    }
  });

  it.each([
    ["particle.create", { name: "Angle (Degrees)", unit: "°", defaultValue: [0], min: undefined, max: undefined }],
    ["shape.cone", { name: "Angle (Degrees)", unit: "°", defaultValue: [30], min: 0.572958, max: 180 }],
  ] as const)("shows %s's angle pin, default and bounds in degrees when Angle Unit is Degrees", (type, expected) => {
    const radians = particleNodeDefinitionFor({ type, properties: { angleUnit: "radians" } })!.inputs.find((pin) => pin.id === "angle")!;
    expect(radians.name).toBe("Angle (Radians)");
    expect(radians.unit).toBe("rad");
    const degrees = particleNodeDefinitionFor({ type, properties: { angleUnit: "degrees" } })!.inputs.find((pin) => pin.id === "angle")!;
    expect({ name: degrees.name, unit: degrees.unit, defaultValue: degrees.defaultValue, min: degrees.min, max: degrees.max })
      .toEqual(expected);
    // Every other pin is untouched.
    const others = (properties: Record<string, unknown>) =>
      particleNodeDefinitionFor({ type, properties })!.inputs.filter((pin) => pin.id !== "angle");
    expect(others({ angleUnit: "degrees" })).toEqual(others({ angleUnit: "radians" }));
  });
});
