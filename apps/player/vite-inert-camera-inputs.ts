import type { Plugin } from "vite";

/** Babylon's inputs of a free camera, each with the name the camera finds it by. */
const INPUTS: Readonly<Record<string, string>> = {
  FreeCameraKeyboardMoveInput: "keyboard", FreeCameraMouseInput: "mouse", FreeCameraMouseWheelInput: "mouseWheel", FreeCameraTouchInput: "touch",
};
const PREFIX = "\0haptic:inert-camera-input:";

/**
 * Babylon's free camera builds a keyboard, mouse and touch input for itself, and a game uses none: Haptic places every
 * camera, moves the console's free camera itself, and never attaches a control. So a game gets inputs that do nothing in
 * their place. The class itself stays, as Babylon's glTF loader makes one for a file's camera.
 */
export function inertCameraInputs(): Plugin {
  return {
    name: "inert-camera-inputs",
    enforce: "pre",
    resolveId(source) {
      const name = /(?:^|\/)(freeCamera\w+Input)\.js$/.exec(source)?.[1];
      const input = name && name[0]!.toUpperCase() + name.slice(1);
      return input && Object.hasOwn(INPUTS, input) ? `${PREFIX}${input}` : null;
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return null;
      const name = id.slice(PREFIX.length);
      return `export class ${name} {
  getClassName() { return "${name}"; }
  getSimpleName() { return "${INPUTS[name]}"; }
  attachControl() {}
  detachControl() {}
}`;
    },
  };
}
