import { expect, it } from "vitest";
import { HAPTIC_LIGHTING_FUNCTIONS_GLSL, hapticLightingGlsl } from "@haptic/render/editor-proofs";
import { referenceFunctions, referenceMain } from "./main-pass-exactness-proof";

// The proof (`e2e/main-pass-exactness.spec.ts`) makes its reference by replacing exact lines of the light block's shader.
// A reworded line fails it only in a browser, inside a Material's build; here it fails at once, and names the line.
it("finds every line of the light block's shader that the main pass exactness proof replaces", () => {
  const reference = referenceFunctions(HAPTIC_LIGHTING_FUNCTIONS_GLSL);
  expect(reference).toContain("bool sunFacing = true;");
  const inputs = new Proxy({}, { get: (_target, name) => String(name) }) as Parameters<typeof hapticLightingGlsl>[0] & Parameters<typeof hapticLightingGlsl>[1];
  expect(referenceMain(hapticLightingGlsl(inputs, inputs))).toContain("hapticScreenLit = hapticScreenShadowLit(");
  // It works out a light's direction only after the shadow lookup, so the lookup may not read it.
  const loop = reference.slice(reference.indexOf("void hapticDirectLights("));
  const lookup = loop.slice(0, loop.indexOf("float lit = hapticShadow("));
  expect(lookup.match(/[(,] *L[,)]/)).toBeNull();
});
