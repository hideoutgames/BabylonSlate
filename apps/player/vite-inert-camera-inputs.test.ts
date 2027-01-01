import { CameraInputsManager } from "@babylonjs/core/Cameras/cameraInputsManager";
import { describe, expect, it } from "vitest";
import { inertCameraInputs } from "./vite-inert-camera-inputs";

const { resolveId, load } = inertCameraInputs() as unknown as { resolveId(source: string): string | null; load(id: string): string | null };

describe("inertCameraInputs", () => {
  it.each([
    ["FreeCameraKeyboardMoveInput", "keyboard"], ["FreeCameraMouseInput", "mouse"], ["FreeCameraMouseWheelInput", "mouseWheel"], ["FreeCameraTouchInput", "touch"],
  ])("gives a camera a %s that does nothing, under the name it is found by", async (name, simpleName) => {
    const id = resolveId(`../Cameras/Inputs/${name[0]!.toLowerCase()}${name.slice(1)}.js`);
    expect(id).not.toBeNull();
    const source = load(id!)!;
    const made = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`) as Record<string, new () => object>;
    // As Babylon's own manager takes, checks, attaches and lets go of one.
    const inputs = new CameraInputsManager({} as never);
    inputs.add(new made[name]!() as never);
    expect(Object.keys(inputs.attached)).toEqual([simpleName]);
    inputs.attachElement();
    inputs.checkInputs();
    inputs.detachElement();
    inputs.clear();
    expect(inputs.attached).toEqual({});
  });

  it.each(["../Cameras/Inputs/BaseCameraMouseWheelInput.js", "../Cameras/Inputs/arcRotateCameraPointersInput.js", "./freeCamera.pure.js", "./freeCameraInputsManager.pure.js"])("leaves %s alone", (source) => {
    expect(resolveId(source)).toBeNull();
    expect(load(source)).toBeNull();
  });
});
