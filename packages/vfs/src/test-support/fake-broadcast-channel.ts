/**
 * `BroadcastChannel` double: instances with the same name created from one
 * factory hear each other's messages (never their own), delivered in a later
 * task as the browser does; a closed instance neither sends nor hears. Separate
 * factories stand for contexts that cannot hear each other (another browser profile).
 */
export function createFakeBroadcastChannels() {
  const open = new Set<FakeBroadcastChannel>();
  class FakeBroadcastChannel {
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    private closed = false;
    readonly name: string;
    constructor(name: string) {
      this.name = name;
      open.add(this);
    }
    postMessage(data: unknown): void {
      if (this.closed) throw new DOMException("BroadcastChannel is closed.", "InvalidStateError");
      const copy = structuredClone(data);
      for (const other of open) {
        if (other === this || other.name !== this.name) continue;
        setTimeout(() => {
          if (!other.closed) other.onmessage?.({ data: copy } as MessageEvent<unknown>);
        }, 0);
      }
    }
    close(): void {
      this.closed = true;
      open.delete(this);
    }
  }
  return FakeBroadcastChannel as unknown as typeof BroadcastChannel;
}
