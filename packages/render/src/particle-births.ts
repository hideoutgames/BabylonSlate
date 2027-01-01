import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { checkedShader } from "./checked-shader";

/**
 * `gpuUpdateParticles.vertex`, which also gives a particle numbers of its own at its birth, as the CPU does. Babylon 9.40
 * keeps four of them for each place in the buffer, for good, and looks the others up at place times number: after as many
 * births as the Capacity every particle had the size, lifetime, launch and color of the one before it in its place, and
 * the first place had the same ones whatever its number. The new four are a hash of the four before (pcg4d, Jarzynski and
 * Olano, "Hash Functions for GPU Rendering"), in whole numbers, so that one tells nothing of the next, and the rest is
 * looked up by them alone. A run hangs on the first numbers Babylon draws and nothing else.
 */
export function gpuParticleBirthShader(source: string): string {
  return checkedShader(source, "particle births on the GPU")
    .replace(/vec2\(float\(gl_VertexID\)\*offset\/currentCount,0\)/g, "vec2(offset,0)", 2)
    .replace("void main() {", `vec4 hapticNewSeed(vec4 before) {
uvec4 bits=floatBitsToUint(before)*1664525u+1013904223u;
bits.x+=bits.y*bits.w;bits.y+=bits.z*bits.x;bits.z+=bits.x*bits.y;bits.w+=bits.y*bits.z;
bits^=bits>>16u;
bits.x+=bits.y*bits.w;bits.y+=bits.z*bits.x;bits.z+=bits.x*bits.y;bits.w+=bits.y*bits.z;
return vec4(bits>>8u)/16777216.0;
}
void main() {`)
    // From here to the end of the birth, `seed` is the new one.
    .replace("if (shouldEmit) {", "if (shouldEmit) {vec4 seed=hapticNewSeed(seed);").value;
}

let adapted = false;
/** Has every GPU system give each birth its own random numbers. Call before the first one steps: its program is made then. */
export function drawNumbersAtBirth(): void {
  if (adapted) return;
  adapted = true;
  const store = ShaderStore.ShadersStore;
  store.gpuUpdateParticlesVertexShader = gpuParticleBirthShader(store.gpuUpdateParticlesVertexShader!);
}
