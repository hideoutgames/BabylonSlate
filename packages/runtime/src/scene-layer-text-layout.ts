import {
  mergeText2DFontMetricsTable, mergeText2DLayoutFonts, text2DLayoutFontCatalog, text2DTableFontSource,
  type OverlayLayoutText, type Text2DFontMetricsTable, type Text2DGlyphRequest, type Text2DLayoutFonts,
} from "@haptic/core";
import type { ActorComponent } from "@haptic/object-model";
import type { SceneLayerLayoutText } from "./scene-layer-layout";
import type { SceneLayerTextInputs } from "./scene-layer-layout-inputs";

/** What the text layout reads from the session's reveal runtime. */
export interface SceneLayerTextReveals {
  readonly layoutRevision: number;
  displayText(component: ActorComponent): unknown;
  revealedUnits(component: ActorComponent): number | undefined;
}

/** At most this many glyphs a session asks its host for; past it, glyphs the table lacks stay estimated. */
export const SCENE_LAYER_TEXT_GLYPH_REQUEST_LIMIT = 4096;

export interface SceneLayerTextLayoutOptions {
  /** The layout fonts the load carried. */
  fonts?: Text2DLayoutFonts;
  /** The host measures the layout fonts after the load and sends them (`add`); until then layers hold readiness. */
  fontsPending?: boolean;
  /** Ask the host to measure glyphs the table lacks; it answers with `addGlyphs`. */
  requestGlyphs?: (requests: Text2DGlyphRequest[]) => void;
}

/**
 * How Play lays Scene Layer text out in the game worker: from the layout fonts its host measured at load (and any a
 * later load added), exactly as that host's renderer draws, and from what texts draw beyond their variables (a Rich
 * Text's drawn text, a Size to Revealed reveal's started characters). Without layout fonts (a host that measures no
 * fonts, such as headless tests) glyphs take the bundled face's cells, as a renderer without a canvas draws them.
 *
 * A glyph, face or variant the table lacks (a script wrote a character no load measured) is estimated for that layout
 * and asked of the host once per session (`flushGlyphRequests`); its answer merges into the table and moves
 * `fontsRevision`, so the layout gate runs that layout once more, exactly. The table lives as long as the session's runtime.
 */
export class SceneLayerTextLayout implements SceneLayerTextInputs {
  private fonts: Text2DLayoutFonts | undefined;
  private layoutText: OverlayLayoutText = {};
  /** Moves whenever the font table changes. */
  fontsRevision = 0;
  private pendingFonts: boolean;
  private readonly reveals: () => SceneLayerTextReveals | undefined;
  private readonly requestGlyphs: ((requests: Text2DGlyphRequest[]) => void) | undefined;
  /** Every glyph this session asked for, answered or not: none is asked twice. */
  private readonly requested = new Set<string>();
  private pendingRequests: Text2DGlyphRequest[] = [];

  constructor(options: SceneLayerTextLayoutOptions, reveals: () => SceneLayerTextReveals | undefined) {
    this.reveals = reveals;
    this.requestGlyphs = options.requestGlyphs;
    this.pendingFonts = options.fontsPending === true && !options.fonts;
    if (options.fonts) this.add(options.fonts);
  }

  /** Moves whenever a drawn text or a revealed count changes. */
  get revealRevision(): number {
    return this.reveals()?.layoutRevision ?? 0;
  }

  /** The host has yet to send the layout fonts it measures after the load. */
  get fontsPending(): boolean {
    return this.pendingFonts;
  }

  /** Add a load's layout fonts (null: the host measures none, text keeps the bundled face); later stacks win, glyphs are kept. */
  add(fonts: Text2DLayoutFonts | null): void {
    this.pendingFonts = false;
    if (!fonts) return;
    this.fonts = this.fonts ? mergeText2DLayoutFonts(this.fonts, structuredClone(fonts)) : structuredClone(fonts);
    this.rebuild();
  }

  /** Add glyphs the host measured on request; layout runs again when any is new. */
  addGlyphs(table: Text2DFontMetricsTable): void {
    if (!this.fonts || !mergeText2DFontMetricsTable(this.fonts.table, structuredClone(table))) return;
    this.rebuild();
  }

  /** Send the glyphs layouts since the last flush missed to the host, once each. */
  flushGlyphRequests(): void {
    if (this.pendingRequests.length === 0) return;
    const requests = this.pendingRequests;
    this.pendingRequests = [];
    this.requestGlyphs?.(requests);
  }

  drawnText(component: ActorComponent): unknown {
    return this.reveals()?.displayText(component) ?? component.getVariable("text");
  }

  revealedUnits(component: ActorComponent): number | undefined {
    return this.reveals()?.revealedUnits(component);
  }

  /** The layout's text options for `SceneLayerLayout.update`. */
  layout(): SceneLayerLayoutText {
    return { layout: this.layoutText, inputs: this };
  }

  /** A fresh source (and so a fresh text layout cache) over the grown table. */
  private rebuild(): void {
    const fonts = this.fonts!;
    this.layoutText = {
      fonts: text2DLayoutFontCatalog(fonts),
      source: text2DTableFontSource(fonts.table, this.requestGlyphs ? (request) => this.miss(request) : undefined),
    };
    this.fontsRevision++;
  }

  private miss(request: Text2DGlyphRequest): void {
    const key = `${request.stack}|${request.pixelSize}|${request.variant}|${request.ch}`;
    if (this.requested.has(key) || this.requested.size >= SCENE_LAYER_TEXT_GLYPH_REQUEST_LIMIT) return;
    this.requested.add(key);
    this.pendingRequests.push(request);
  }
}
