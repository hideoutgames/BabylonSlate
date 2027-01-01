import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { gpuUpdateParticlesVertexShader } from "@babylonjs/core/Shaders/gpuUpdateParticles.vertex";
import { describe, expect, it } from "vitest";
import { gpuParticleBirthShader } from "./particle-births";

describe("the birth of a particle on the GPU", () => {
  const [birth, life] = gpuParticleBirthShader(gpuUpdateParticlesVertexShader.shader).split("} else {float directionScale");

  it("draws numbers of its own before it reads any, and keeps them for its life", () => {
    const [before, born] = birth!.split("if (shouldEmit) {vec4 seed=hapticNewSeed(seed);");
    // Every number of a birth is read after that, by it or by what it looks up in the tables.
    expect(before!.match(/\bseed\b/g)).toEqual(["seed"]);
    for (const read of ["getRandomVec4(seed.x)", "getRandomVec3(seed.y)", "getRandomVec3(seed.z)", "outSeed=seed;"]) expect(born).toContain(read);
    expect(life).toContain("outLife=life;outSeed=seed;");
    expect(life).not.toContain("hapticNewSeed");
  });

  it("looks the tables up by those numbers alone, not by its place in the buffer, whose first is 0 for every number", () => {
    expect(birth!.match(/texture\(randomSampler2?,vec2\(offset,0\)\)/g)).toHaveLength(2);
    expect(birth!.match(/gl_VertexID/g)).toEqual(["gl_VertexID"]);
  });

  it("gives each value a number of its own, where Babylon reads Lifetime and Start Rotation from one, Scale X and Color, and Scale Y, Speed, Rotation Speed and a sprite's first cell", () => {
    /** By channel of the one lookup that Babylon has for all of these, what is worked out from it. */
    const readers = (shader: string) => Object.fromEntries(["r", "g", "b", "a"].map((channel) =>
      [channel, [...new Set([...shader.matchAll(new RegExp(`(\\w+(?:\\.\\w)?)=[^;=]*randoms\\.${channel}`, "g"))].map(([, value]) => value))].sort()]));
    const [babylons] = gpuUpdateParticlesVertexShader.shader.split("} else {float directionScale");
    expect(readers(babylons!)).toEqual({ r: ["outAngle", "outAngle.x", "outLife"], g: ["outSize.x"], b: ["outColor", "outSize.y"], a: ["outAngle.y", "outCellStartOffset", "outSize.z", "power"] });
    expect(readers(birth!)).toEqual({ r: ["outLife"], g: ["outSize.x"], b: ["outSize.y"], a: ["outSize.z"] });
  });

  it("is the program of every GPU emitter, whatever it randomizes", async () => {
    const { createBabylonParticleSystem } = await import("./particle-system-factory");
    const engine = new NullEngine(), scene = new Scene(engine);
    engine.getCaps().supportTransformFeedbacks = true;
    expect(ShaderStore.ShadersStore.gpuUpdateParticlesVertexShader).not.toContain("hapticNewSeed");
    for (const name of ["first", "second"]) createBabylonParticleSystem(name, scene, 16, true);
    expect(ShaderStore.ShadersStore.gpuUpdateParticlesVertexShader!.match(/vec4 seed=hapticNewSeed\(seed\)/g)).toHaveLength(1);
    scene.dispose();
    engine.dispose();
  });
});
