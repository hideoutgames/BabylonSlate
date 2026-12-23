/**
 * How Stats looks in every host: Play and Simulate (`StatsHud`), Preview Build and exported games (`mountPlayerHud`).
 * It stands over a game's picture, not on the editor's chrome, so its colors are fixed: the same in each theme and in a
 * game that has none. The plain line is set as the viewport's Show FPS readout is (`ViewportFpsCounter`), with no panel.
 * Opened, it is one flat panel of label and number lines: a fixed column of characters, so the numbers keep their edge
 * in every font. No blur and no shadow around it, which would be composed again for every frame of the game behind it.
 *
 * `.stats-hud` fills columns downwards and shows whole columns only: `data-open` rounds its width down to them. A host
 * gives it the height to fill.
 */
export const STATS_HUD_CSS = `
.stats-hud {
  --stats-column: calc(25ch + 12px);
  --stats-script: #6d9df5;
  --stats-physics: #c4568c;
  --stats-warn: #ff6467;
  display: flex;
  flex-flow: column wrap;
  align-content: flex-start;
  column-gap: 1px;
  width: fit-content;
  color: rgb(255 255 255 / 92%);
  font: 500 11px/14px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  font-variant-numeric: tabular-nums;
  text-align: left;
  white-space: nowrap;
}
.stats-hud[data-open] {
  width: 100%;
  width: max(var(--stats-column), calc(round(down, 100% + 1px, var(--stats-column) + 1px) - 1px));
  overflow-x: clip;
}
.stats-hud-section { display: contents; }
.stats-hud-block { box-sizing: border-box; padding: 2px 6px; }
.stats-hud[data-open] .stats-hud-block { width: var(--stats-column); background: rgb(16 16 16 / 84%); }
.stats-hud-block:first-child { padding-top: 4px; }
.stats-hud-block:last-child { padding-bottom: 4px; }
.stats-hud-section > .stats-hud-block:first-child { border-top: 1px solid rgb(255 255 255 / 10%); }
.stats-hud-main { padding-block: 4px; }
.stats-hud:not([data-open]) .stats-hud-main { font-weight: 600; text-shadow: 0 1px 2px rgb(0 0 0 / 75%); }
.stats-hud-header { display: flex; align-items: center; }
.stats-hud-fps { min-width: 7ch; font-weight: 600; }
.stats-hud-fps[data-pace="on-time"] { color: #05df72; }
.stats-hud-fps[data-pace="slow"] { color: #ffdf20; }
.stats-hud-fps[data-pace="late"] { color: var(--stats-warn); }
.stats-hud-time { min-width: 9ch; margin-left: auto; text-align: right; }
.stats-hud-graph { display: block; width: 100%; height: 24px; margin: 3px 0; }
.stats-hud-graph .stats-hud-script { fill: var(--stats-script); }
.stats-hud-graph .stats-hud-physics { fill: var(--stats-physics); }
.stats-hud-graph .stats-hud-over { fill: var(--stats-warn); }
.stats-hud-graph line { stroke: rgb(255 255 255 / 35%); stroke-dasharray: 3 3; vector-effect: non-scaling-stroke; }
.stats-hud-title { margin: 0; font: inherit; font-weight: 600; }
.stats-hud-line { display: flex; justify-content: space-between; column-gap: 0.5ch; }
.stats-hud-part { padding-left: 1ch; }
.stats-hud-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: rgb(255 255 255 / 62%); }
.stats-hud-label[data-key]::before { content: ""; display: inline-block; width: 5px; height: 5px; margin-right: 5px; vertical-align: 1px; }
.stats-hud-label[data-key="script"]::before { background: var(--stats-script); }
.stats-hud-label[data-key="physics"]::before { background: var(--stats-physics); }
.stats-hud-value { flex-shrink: 0; }
.stats-hud-unit, .stats-hud-none { color: rgb(255 255 255 / 62%); }
.stats-hud-prose { display: block; white-space: normal; }
.stats-hud-line[data-warn], .stats-hud-line[data-warn] > *, .stats-hud-line[data-warn] .stats-hud-unit { color: var(--stats-warn); }
`;
