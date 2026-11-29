import {
  mergeText2DLayoutFonts, text2DLayoutFontCatalog, text2DTableFontSource,
  type OverlayLayoutText, type Text2DLayoutFonts,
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

/**
 * How Play lays Scene Layer text out in the game worker: from the layout fonts its host measured at load (and any a
 * later load added), exactly as that host's renderer draws, and from what texts draw beyond their variables (a Rich
 * Text's drawn text, a Size To Revealed reveal's started characters). Without layout fonts (a host that measures no
 * fonts, such as headless tests) glyphs take the bundled face's cells, as a renderer without a canvas draws them.
 */
export class SceneLayerTextLayout implements SceneLayerTextInputs {
  private fonts: Text2DLayoutFonts | undefined;
  private layoutText: OverlayLayoutText = {};
  private fontsRevision = 0;
  private readonly reveals: () => SceneLayerTextReveals | undefined;

  constructor(fonts: Text2DLayoutFonts | undefined, reveals: () => SceneLayerTextReveals | undefined) {
    this.reveals = reveals;
    if (fonts) this.add(fonts);
  }

  /** Moves whenever a font table, a drawn text or a revealed count changes. */
  get revision(): number {
    return this.fontsRevision + (this.reveals()?.layoutRevision ?? 0);
  }

  /** Add a load's layout fonts; later stacks win, glyphs are kept. */
  add(fonts: Text2DLayoutFonts): void {
    this.fonts = this.fonts ? mergeText2DLayoutFonts(this.fonts, structuredClone(fonts)) : structuredClone(fonts);
    this.layoutText = { fonts: text2DLayoutFontCatalog(this.fonts), source: text2DTableFontSource(this.fonts.table) };
    this.fontsRevision++;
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
}
