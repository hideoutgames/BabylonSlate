import { describe, expect, it } from "vitest";
import { DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "@haptic/core";
import type { CreateEngineOptions } from "./create-engine-types";
import { ownInitialSourceOptions, releaseInitialSourceOptions } from "./initial-source-options";

describe("initial source options", () => {
  it("drops every initial source a view's options copy holds, the exported player's installed Model sources included", () => {
    const model = new Blob([new Uint8Array([1, 2])], { type: "model/gltf-binary" });
    const options: CreateEngineOptions = {
      playMode: true,
      frameCap: 30,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      textureBytes: new Map([["wall", new Blob([new Uint8Array([3])])]]),
      modelBytes: new Map([["crate", new Uint8Array([1, 2])]]),
      modelSources: new Map([["crate", model]]),
      fontMsdfPng: new Map([["ui", new Blob([new Uint8Array([4])])]]),
      fontFaceEntries: [{ guid: "ui", family: "UI", bytes: new ArrayBuffer(1) }],
      materialDocuments: new Map(),
      audioReverbBytes: new Uint8Array([5]),
    };
    releaseInitialSourceOptions(options);
    // Released sources stay alive only through the views that still use them; the view's settings outlive the lease.
    expect(options).toEqual({ playMode: true, frameCap: 30, renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS) });
  });

  it("keeps its own Maps, the audio and particle libraries' included, when the host empties the ones it gave", () => {
    const attenuations = new Map([["near", {}]]), systems = new Map([["sparks", {}]]), sprites = new Map([["coin", {}]]);
    const empty = new Map();
    const options = {
      frameCap: 30, spritePayloads: sprites, particleLibrary: { systems, emitters: empty },
      audioLibrary: { mixerGuid: "main", mixers: empty, channels: empty, audio: empty, attenuations },
    } as unknown as CreateEngineOptions;
    ownInitialSourceOptions(options);
    for (const map of [attenuations, systems, sprites]) map.clear();
    expect([...options.spritePayloads!.keys(), ...options.particleLibrary!.systems.keys(), ...options.audioLibrary!.attenuations.keys()])
      .toEqual(["coin", "sparks", "near"]);
    expect({ mixer: options.audioLibrary!.mixerGuid, frameCap: options.frameCap }).toEqual({ mixer: "main", frameCap: 30 });
  });
});
