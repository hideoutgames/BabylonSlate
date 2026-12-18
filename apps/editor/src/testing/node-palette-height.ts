/**
 * Gives the Add Node palette's scrolling body (`node-palette-body`) a height, so it mounts only the rows near view
 * as it does on screen. jsdom reports a 0 height, for which the palette mounts every row: a Class graph's whole
 * catalog (over 1600 rows) per opening, which makes a test that opens it slow. Returns the restore; call it in
 * `afterEach` or a `finally`.
 */
export function stubNodePaletteBodyHeight(height = 440): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.getAttribute("data-testid") === "node-palette-body") return height;
      return descriptor?.get?.call(this) ?? 0;
    },
  });
  return () => {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, "clientHeight", descriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  };
}
