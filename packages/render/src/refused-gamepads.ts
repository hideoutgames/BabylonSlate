/**
 * Where the site keeps gamepads from the page (`Permissions-Policy: gamepad=()`, a frame without `allow="gamepad"`),
 * `navigator.getGamepads` throws, and the browser reports each such call. Babylon reads the gamepads as it builds a
 * scene, so the game would fail to start. Called before the page's first scene: such a page has no gamepads from then on.
 */
export function acceptRefusedGamepads(page: { getGamepads?: () => unknown } | undefined = globalThis.navigator): void {
  try { page?.getGamepads?.(); }
  catch { Object.defineProperty(page, "getGamepads", { configurable: true, writable: true, value: () => [] }); }
}
