import type { IDockviewPanelProps } from "dockview-react";
import { PanelFrame, valueRulerTicks } from "@haptic/editor-kit";
import {
  attenuationPlotEnd,
  attenuationPlotPoints,
  type ResolvedSoundAttenuation,
} from "@haptic/assets";
import { useSoundAttenuation } from "../lib/use-sound-attenuation";

const VOLUME_TICKS = [1, 0.75, 0.5, 0.25, 0];

/**
 * Volume (up) by distance (across) from 0 to a little past Max Radius, with the steps where the volume jumps and
 * named guides at Inner Radius and Max Radius. It fills its window; the lines keep their thickness.
 */
export function AttenuationFalloffPlot({
  attenuation,
}: {
  attenuation: Pick<ResolvedSoundAttenuation, "innerRadius" | "maxRadius" | "curve">;
}) {
  const end = attenuationPlotEnd(attenuation);
  const x = (distance: number) => (distance / end) * 100;
  const line = attenuationPlotPoints(attenuation, 96)
    .map((point, index) => `${index === 0 ? "M" : "L"} ${x(point.distance).toFixed(3)} ${((1 - point.gain) * 100).toFixed(3)}`)
    .join(" ");
  // About six distances whatever the width.
  const distances = valueRulerTicks(0, end, 540, 90).major;
  const label = "pointer-events-none absolute text-[11px] whitespace-nowrap text-muted-foreground tabular-nums";
  return (
    <div className="grid h-full min-h-40 grid-cols-[2.5rem_minmax(0,1fr)] grid-rows-[1.75rem_minmax(0,1fr)_1.5rem] p-3 pt-1">
      <p className="col-span-2 text-xs text-muted-foreground">Volume by Distance</p>
      <div className="relative" aria-hidden="true">
        {VOLUME_TICKS.map((gain) => (
          <span key={gain} className={`${label} right-2 -translate-y-1/2`} style={{ top: `${(1 - gain) * 100}%` }}>
            {`${gain * 100}%`}
          </span>
        ))}
      </div>
      <div className="relative">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          data-testid="attenuation-falloff-plot"
          role="img"
          aria-label="Attenuation falloff"
        >
          <g stroke="currentColor" strokeOpacity={0.09}>
            {VOLUME_TICKS.map((gain) => (
              <line key={gain} x1={0} x2={100} y1={(1 - gain) * 100} y2={(1 - gain) * 100} vectorEffect="non-scaling-stroke" />
            ))}
            {distances.map((distance) => (
              <line key={distance} x1={x(distance)} x2={x(distance)} y1={0} y2={100} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
          <path d={`${line} L 100 100 L 0 100 Z`} fill="currentColor" fillOpacity={0.05} />
          {[attenuation.innerRadius, attenuation.maxRadius].map((radius, index) => (
            <line
              key={index}
              x1={x(radius)}
              x2={x(radius)}
              y1={0}
              y2={100}
              stroke="currentColor"
              strokeOpacity={0.4}
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {/* Each beside its guide on the side the curve leaves free: under it at Inner Radius, over it at Max Radius. */}
        <span className={`${label} bottom-1.5 pl-1.5`} style={{ left: `${x(attenuation.innerRadius)}%` }} aria-hidden="true">Inner Radius</span>
        <span className={`${label} top-1.5 -translate-x-full pr-1.5`} style={{ left: `${x(attenuation.maxRadius)}%` }} aria-hidden="true">Max Radius</span>
      </div>
      <div className="relative col-start-2" aria-hidden="true">
        {distances.map((distance) => (
          <span key={distance} className={`${label} top-1.5 -translate-x-1/2`} style={{ left: `${x(distance)}%` }}>
            {distance}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Sound Attenuation **Falloff** window. */
export function SoundAttenuationFalloffPanel(_props: IDockviewPanelProps) {
  void _props;
  const { attenuation, curve } = useSoundAttenuation();
  return (
    <PanelFrame data-testid="sound-attenuation-falloff-panel">
      <AttenuationFalloffPlot attenuation={{ ...attenuation, curve }} />
    </PanelFrame>
  );
}
