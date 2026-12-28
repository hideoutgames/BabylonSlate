/** Frames asked of one source, `requestAnimationFrame`'s way: a callback runs once, in the next frame. */
export interface ViewFrameSource {
  request(callback: FrameRequestCallback): number;
  cancel(id: number): void;
}

/**
 * Frames of an editor view for what moves its camera while held (fly keys, zoom buttons, the camera stick): each
 * callback runs at the start of the view's next drawn frame, with that frame's time. A loop of page animation frames
 * would keep the browser running the ones a frame cap leaves out, which timer pacing avoids (`engine-frame-phase.ts`).
 * While the view draws nothing (hidden, under a dialog) its callbacks wait.
 */
export class ViewFrames implements ViewFrameSource {
  private queued = new Map<number, FrameRequestCallback>();
  private running = new Map<number, FrameRequestCallback>();
  private lastId = 0;
  private readonly onRequest: () => void;

  /** `onRequest` is told of each request: an idle view must not leave it to its next half-rate slot. */
  constructor(onRequest: () => void) {
    this.onRequest = onRequest;
  }

  readonly request = (callback: FrameRequestCallback): number => {
    this.queued.set(++this.lastId, callback);
    this.onRequest();
    return this.lastId;
  };

  readonly cancel = (id: number): void => {
    this.queued.delete(id);
    this.running.delete(id);
  };

  /** The view draws a frame at `time`: what was asked before it runs now, what that asks for in the next. */
  run(time: number): void {
    if (!this.queued.size) return;
    const due = this.queued;
    this.queued = this.running;
    this.running = due;
    try {
      for (const callback of due.values()) callback(time);
    } finally {
      due.clear();
    }
  }
}
