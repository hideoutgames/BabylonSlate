import { afterEach, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import "@babylonjs/core/Shaders/pass.fragment";
import { ThinDisplayColorPostProcess } from "./display-color-task";
import { OwnedPostProcess } from "./owned-post-process";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

function nullEngine() {
  const engine = new NullEngine();
  disposers.push(() => engine.dispose());
  return engine;
}

/** What the bridge between two views, or another pass with the same program, holds. */
function holdElsewhere(effect: Effect) {
  effect._refCount += 1;
  return () => effect._refCount;
}

it("gives back one reference when a Display Color pass replaces its program", async () => {
  const engine = nullEngine();
  const configuration = new ImageProcessingConfiguration();
  const pass = new ThinDisplayColorPostProcess("display colour", engine, { imageProcessing: { configuration, fromLinearSpace: true } } as never);
  pass.compileFor(Constants.TEXTURETYPE_HALF_FLOAT, Constants.TEXTURETYPE_UNSIGNED_BYTE);
  const previous = pass.effect;
  await vi.waitFor(() => expect(previous.isReady()).toBe(true));
  const references = holdElsewhere(previous);
  configuration.toneMappingEnabled = true;
  expect(pass.effect).not.toBe(previous);
  await Promise.all(pass.retirements.map((retirement) => retirement.released));
  expect(previous.isDisposed).toBe(false);
  expect(references()).toBe(1);
  pass.dispose();
});

it("gives back one reference when an owned post process replaces its program, and none for the same one", async () => {
  const engine = nullEngine();
  const pass = new OwnedPostProcess("owned", "pass", { engine });
  const previous = pass.getEffect();
  await vi.waitFor(() => expect(previous.isReady()).toBe(true));
  const references = holdElsewhere(previous);
  pass.updateEffect(null);
  expect(pass.getEffect()).toBe(previous);
  expect(references()).toBe(2);
  pass.updateEffect("#define OTHER");
  expect(pass.getEffect()).not.toBe(previous);
  expect(previous.isDisposed).toBe(false);
  expect(references()).toBe(1);
  pass.dispose();
  await pass.whenReleased();
});

it("reads its image processing's defines alone while neither they nor its formats change", async () => {
  const engine = nullEngine();
  const configuration = new ImageProcessingConfiguration();
  const pass = new ThinDisplayColorPostProcess("display colour", engine, { imageProcessing: { configuration, fromLinearSpace: true } } as never);
  const half = () => pass.compileFor(Constants.TEXTURETYPE_HALF_FLOAT, Constants.TEXTURETYPE_UNSIGNED_BYTE);
  half();
  const { effect } = pass;
  const lists = vi.spyOn(ImageProcessingConfiguration, "PrepareUniforms");
  try {
    half();
    half();
    expect(lists).not.toHaveBeenCalled();
    expect(pass.effect).toBe(effect);
    configuration.vignetteEnabled = true;
    half();
    expect(lists).toHaveBeenCalledTimes(1);
    expect(pass.effect.defines).toContain("#define VIGNETTE;");
    pass.compileFor(Constants.TEXTURETYPE_UNSIGNED_BYTE, Constants.TEXTURETYPE_UNSIGNED_BYTE);
    expect(lists).toHaveBeenCalledTimes(2);
  } finally {
    lists.mockRestore();
  }
  await Promise.all(pass.retirements.map((retirement) => retirement.released));
  pass.dispose();
});
