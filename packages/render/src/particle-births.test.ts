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
