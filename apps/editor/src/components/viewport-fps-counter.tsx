import { cn } from "@haptic/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { useEditorViewportPrefs } from "../lib/viewport-engine-prefs";
import { FPS_UPDATE_MS, FPS_WINDOW_MS, fpsTone, framesPerSecond, type FpsTone, type FrameSample } from "../lib/viewport-fps";

const TONE_CLASS: Record<FpsTone, string> = {
  good: "text-green-400",
  fair: "text-yellow-300",
  poor: "text-orange-500",
  bad: "text-red-500",
};

/**
 * The View menu's **Show FPS** readout: frames the viewport showed per second, as plain text right-aligned
 * under the toolbar's view island. Reads the view's render scheduler, so it counts this viewport's frames only. A frame
 * an idle view answers with the picture it holds counts too: it would have drawn the same one.
 */
export function ViewportFpsCounter({
  scheduler,
  className,
  testId = "viewport-fps",
}: {
  /** The viewport's render scheduler, or null while its Engine is not running. */
  scheduler: () => { stats(): { renderedFrames: number; stillFrames: number } } | null | undefined;
  className?: string;
  testId?: string;
}) {
  const { showFps } = useEditorViewportPrefs();
  const [fps, setFps] = useState<number | null>(null);
  // Hosts pass a fresh getter each render; reading it through a ref keeps the samples across renders.
  const schedulerRef = useRef(scheduler);
  schedulerRef.current = scheduler;

  useEffect(() => {
    if (!showFps) {
      setFps(null);
      return;
    }
    let samples: FrameSample[] = [];
    const sample = () => {
      const stats = schedulerRef.current()?.stats();
      if (!stats) {
        samples = [];
        setFps(null);
        return;
      }
      const at = performance.now(), frames = stats.renderedFrames + stats.stillFrames;
      // A new Engine starts its count again; drop samples from the previous one.
      if (samples.length > 0 && frames < samples[samples.length - 1]!.frames) samples = [];
      samples.push({ at, frames });
      while (samples.length > 2 && at - samples[1]!.at >= FPS_WINDOW_MS) samples.shift();
      setFps(framesPerSecond(samples));
    };
    sample();
    const timer = window.setInterval(sample, FPS_UPDATE_MS);
    return () => window.clearInterval(timer);
  }, [showFps]);

  if (!showFps || fps === null) return null;
  const tone = fpsTone(fps);
  return (
    <div
      className={cn(
        "pointer-events-none pr-1 font-mono [text-shadow:0_1px_2px_rgb(0_0_0/0.75)] text-[11px] leading-4 font-semibold tabular-nums",
        TONE_CLASS[tone],
        className,
      )}
      data-testid={testId}
      data-tone={tone}
    >
      {fps} FPS
    </div>
  );
}
