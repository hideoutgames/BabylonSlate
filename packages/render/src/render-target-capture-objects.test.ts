import { afterAll, describe, expect, it } from "vitest";
import { AddBlock } from "@babylonjs/core/Materials/Node/Blocks/addBlock";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { NodeMaterialBlockConnectionPointTypes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector2, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultRenderTargetCaptureProperties } from "@haptic/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { DisplayConversion } from "./display-conversion";
import { offsetReach } from "./mirror-offset-bound";
import { MirrorReflectionBlock } from "./mirror-reflection-block";
import { RenderTargetCaptures } from "./render-target-capture";

const optimizeAgain = neverOptimize();
// A browser draws: here the passes are ready and draw nothing, without a spy, which keeps each call.
const passes = RenderTargetTexture.prototype, conversion = DisplayConversion.prototype;
const real = { ready: passes.isReadyForRendering, render: passes.render, converts: conversion.ready, convert: conversion.draw };
passes.isReadyForRendering = () => true;
passes.render = () => {};
conversion.ready = () => true;
conversion.draw = () => {};
afterAll(() => {
  optimizeAgain();
  passes.isReadyForRendering = real.ready;
  passes.render = real.render;
  conversion.ready = real.converts;
  conversion.draw = real.convert;
});

describe("what a frame's Render Target Captures make", () => {
  it("is few objects with two colour captures and a depth capture of 40 meshes", () => {
    const engine = new NullEngine(), allocate = engine.createRenderTargetTexture.bind(engine);
    engine.getCaps().textureHalfFloatRender = true;
    engine.createRenderTargetTexture = (size, options) => {
      const target = allocate(size, options);
      target.texture!.format = (typeof options === "object" ? options.format : undefined) ?? Constants.TEXTUREFORMAT_RGBA;
      return target;
    };
    const scene = new Scene(engine);
    new FreeCamera("main", new Vector3(0, 0, -50), scene);
    const captures = new RenderTargetCaptures(scene);
    captures.setAssets(
      new Map([["one", { mode: "SceneColor", width: 16, height: 8 }], ["two", { mode: "SceneColor", width: 16, height: 8 }], ["depth", { mode: "DepthPass", width: 16, height: 8 }]]),
      new Map(["one", "two", "depth"].map((guid) => [`${guid} texture`, { renderTargetGuid: guid }])));
    const shown = ["one", "two", "depth"].map((guid) => {
      const material = new StandardMaterial(`shows ${guid}`, scene);
      material.diffuseTexture = captures.acquireTexture(`${guid} texture`)!.resource;
      return material;
    });
    const plain = new StandardMaterial("plain", scene);
    for (let index = 0; index < 40; index += 1) {
      const mesh = MeshBuilder.CreateBox(`mesh ${index}`, {}, scene);
      mesh.position.set((index % 8) * 2 - 8, Math.floor(index / 8) * 2 - 4, 0);
      mesh.material = index < 3 ? shown[index]! : plain;
      mesh.computeWorldMatrix(true);
    }
    for (const guid of ["one", "two", "depth"]) {
      const root = new Mesh(`root ${guid}`, scene);
      root.position.z = -30;
      captures.configure(guid, { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: guid, captureEveryFrame: true }, () => root);
    }
    const frame = () => {
      engine.beginFrame();
      engine.endFrame();
      scene.incrementRenderId();
      captures.render();
    };
    for (let call = 0; call < 12; call += 1) frame();
    const drawn = captures.diagnostics().map(({ draws }) => draws);
    frame();
    expect(captures.diagnostics().map(({ draws }, index) => draws - drawn[index]!)).toEqual([1, 1, 1]);
    const made = [...tracedAllocations(frame, 16).objects].sort((a, b) => b[1] - a[1]);
    expect(made.reduce((sum, [, count]) => sum + count, 0), made.map(([who, count]) => `${count} ${who}`).join("\n")).toBeLessThanOrEqual(145);
    captures.dispose();
    engine.dispose();
  });
});

describe("what a mirror's render makes to bound the Offset of its surface", () => {
  it("is nothing while the values behind it stay", () => {
    const reflection = new MirrorReflectionBlock("reflection"), sum = new AddBlock("sum");
    for (const [name, side] of [["a", sum.left], ["b", sum.right]] as const) {
      const input = new InputBlock(name, undefined, NodeMaterialBlockConnectionPointTypes.Vector2);
      input.value = new Vector2(0.1, 0.2);
      input.output.connectTo(side);
    }
    sum.output.connectTo(reflection.offset);
    const reach = { x: 0, y: 0 }, ask = () => { offsetReach(reflection.offset, reach); };
    ask();
    const made = [...tracedAllocations(ask, 16).objects];
    expect(made.reduce((total, [, count]) => total + count, 0), made.map(([who, count]) => `${count} ${who}`).join("\n")).toBe(0);
    expect(reach.x).toBeCloseTo(0.2002 + 1e-4, 9);
  });
});
