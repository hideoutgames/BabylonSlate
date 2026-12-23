import { describe, expect, it } from "vitest";
import {
  TEXT2D_APPEAR_TRANSITIONS,
  parseText2DAppearProperties,
  sampleText2DAppearTransition,
  text2DAppearSoundPlan,
  parseText2DLetterPoses,
  text2DCharacterStarted,
  text2DCustomAppearModeClassId,
  text2DLetterPoseAt,
  text2DCharacterReveal,
  text2DFormattedText,
  text2DFormattedUnits,
  text2DRevealTimeline,
  text2DRevealTimelineFrom,
  text2DShownLetters,
  type Text2DAppearProperties,
} from "./text2d-appear";
import { createRichText2DComponent, createText2DComponent, parseText2DProperties } from "./text2d";
import { setCustomEasingCurves } from "./easing";

type Timing = Partial<Pick<Text2DAppearProperties, "appearModes" | "appearTransition" | "appearInterval" | "appearDuration">>;
/** The timeline of `count` characters without pauses. */
const duration = (count: number, timing: Timing) => text2DRevealTimelineFrom(count, null, timing).duration;
const reveal = (progress: number, index: number, count: number, timing: Timing) =>
  text2DCharacterReveal(progress, index, text2DRevealTimelineFrom(count, null, timing), timing.appearTransition);
const count = (properties: { text: string; rich?: boolean }) => text2DFormattedText(properties.text, undefined, properties).count;
const rounded = (values: ArrayLike<number>) => Array.from(values, (value) => Number(value.toFixed(6)) + 0);

describe("rich text appear properties", () => {
  it("preserves existing visible text while authoring reveal settings only for rich text", () => {
    const legacy = parseText2DProperties({ text: "Old scene" }, { rich: true });
    expect(legacy.appearStart).toBe("revealed");
    expect(duration(9, legacy)).toBe(0);
    expect(reveal(1, 8, 9, legacy)).toBe(1);
    const rich = createRichText2DComponent("rich").properties;
    expect(rich).toMatchObject({ appearModes: [], appearInterval: 0.1, appearDuration: 0.3 });
    expect(createText2DComponent("plain").properties).not.toHaveProperty("appearModes");
    expect(rich).not.toHaveProperty("appearProgress");
  });

  it("normalizes duplicate effects, exclusive Instant, invalid timing, and live progress", () => {
    const parsed = parseText2DAppearProperties({
      appearModes: ["scale", "fade", "scale", "unknown"],
      appearTransition: "invalid", appearInterval: -1, appearDuration: NaN,
      appearStart: "hidden", appearProgress: 2,
    });
    expect(parsed).toEqual({
      appearModes: ["scale", "fade"], appearTransition: "cubicOut", appearInterval: 0.1,
      appearDuration: 0.3, appearStart: "hidden", appearProgress: 1, appearSizeToRevealed: false,
      appearSound: false, appearSoundAssetGuid: null, appearSoundPlay: "everyLetter", appearSoundOffset: 0,
    });
    expect(parseText2DAppearProperties({ appearModes: ["fade", "instant", "slide"] }).appearModes).toEqual(["instant"]);
    expect(parseText2DAppearProperties({ appearInterval: 0, appearDuration: 0, appearProgress: Infinity }))
      .toMatchObject({ appearInterval: 0, appearDuration: 0 });
    expect(parseText2DAppearProperties({ appearProgress: Infinity })).not.toHaveProperty("appearProgress");
    expect(parseText2DAppearProperties({ appearProgress: -0.5 }).appearProgress).toBe(0);
    // Size to Revealed is on only when set to true.
    expect(parseText2DAppearProperties({ appearSizeToRevealed: true }).appearSizeToRevealed).toBe(true);
    expect(parseText2DAppearProperties({ appearSizeToRevealed: "true" }).appearSizeToRevealed).toBe(false);
  });
});

describe("post-format reveal units", () => {
  it("keeps nested effects and image formatting while omitting tags and line breaks from timing", () => {
    const text = "[b][wave=2 intensity=0.5]A[rotate=45][img=icon size=14]😀[/rotate][/wave][/b]\nZ";
    const units = text2DFormattedUnits(text);
    expect(units.map((unit) => unit.kind === "lineBreak" ? "lineBreak" : [unit.kind, unit.index]))
      .toEqual([["glyph", 0], ["image", 1], ["glyph", 2], "lineBreak", ["glyph", 3]]);
    expect(units[1]).toMatchObject({
      kind: "image", guid: "icon", size: 14,
      style: { bold: true }, effects: { waveSpeed: 2, waveIntensity: 0.5, rotate: 45 },
    });
    expect(units[2]).toMatchObject({ kind: "glyph", ch: "😀", style: { bold: true }, effects: { rotate: 45 } });
    expect(units[4]).toMatchObject({ kind: "glyph", ch: "Z", style: { bold: false }, effects: { waveSpeed: 0, rotate: 0 } });
    expect(count({ text })).toBe(4);
    expect(count({ text: "[b]\n[/b]" })).toBe(0);
  });

  it("times literal unknown markup and plain text exactly as displayed", () => {
    expect(count({ text: "[x]" })).toBe(3);
    expect(count({ text: "[b]A[/b]", rich: false })).toBe(8);
    expect(count({ text: "" })).toBe(0);
  });
});

describe("appear timeline", () => {
  const linear = parseText2DAppearProperties({ appearModes: ["fade"], appearTransition: "linear" });

  it("includes the last transition in duration and supports backwards traversal of the same timeline", () => {
    expect(duration(3, linear)).toBeCloseTo(0.5);
    // Halfway through 0.5 seconds, letters started at 0, 0.1, and 0.2 seconds.
    expect(reveal(0.5, 0, 3, linear)).toBeCloseTo(5 / 6);
    expect(reveal(0.5, 1, 3, linear)).toBeCloseTo(0.5);
    expect(reveal(0.5, 2, 3, linear)).toBeCloseTo(1 / 6);
    expect(reveal(0.2, 2, 3, linear)).toBe(0);
    expect(reveal(0.2, 0, 3, linear)).toBeCloseTo(1 / 3);
    expect(reveal(0, 0, 3, linear)).toBe(0);
    expect(reveal(1, 2, 3, linear)).toBe(1);
  });

  it("reveals every character together when interval is zero", () => {
    const simultaneous = { ...linear, appearInterval: 0, appearTransition: "cubicOut" as const };
    expect(duration(20, simultaneous)).toBeCloseTo(0.3);
    expect(reveal(0.5, 0, 20, simultaneous)).toBeCloseTo(0.875);
    expect(reveal(0.5, 19, 20, simultaneous)).toBeCloseTo(0.875);
  });

  it("keeps Instant character staggering without creating a fade or transition tail", () => {
    const instant = parseText2DAppearProperties({ appearModes: ["instant"] });
    expect(duration(3, instant)).toBeCloseTo(0.2);
    expect(reveal(0, 0, 3, instant)).toBe(0);
    expect(reveal(0.25, 0, 3, instant)).toBe(1);
    expect(reveal(0.25, 1, 3, instant)).toBe(0);
    expect(reveal(0.5, 1, 3, instant)).toBe(1);
    expect(reveal(1, 2, 3, instant)).toBe(1);
    expect(duration(3, { ...linear, appearTransition: "instant" })).toBeCloseTo(0.2);
  });

  it("lets Off and zero-duration playback snap between fully hidden and fully visible", () => {
    const off = parseText2DAppearProperties({});
    expect(duration(3, off)).toBe(0);
    expect(duration(0, linear)).toBe(0);
    expect(reveal(0, 0, 3, off)).toBe(0);
    expect(reveal(1, 2, 3, off)).toBe(1);
    expect(reveal(0.5, 0, 3, off)).toBe(0);
    const instant = { ...linear, appearDuration: 0, appearInterval: 0 };
    expect(reveal(0.5, 0, 3, instant)).toBe(0);
    expect(reveal(1, 2, 3, instant)).toBe(1);
  });
});

describe("characters a text draws", () => {
  it("gives none to code points Unicode leaves undrawn, and keeps a variation selector with its symbol", () => {
    const drawn = (text: string) => text2DFormattedText(text, undefined, { rich: true }).units.map((unit) => unit.kind === "glyph" ? unit.ch : unit.kind);
    // An emoji heart beside a count, then a zero-width space, a soft hyphen, a joiner and a byte order mark in a name.
    expect(drawn("\u2764\ufe0f 3")).toEqual(["\u2764\ufe0f", " ", "3"]);
    expect(drawn("\ufeffA\u200bb\u00ad[b]\u200dc[/b]")).toEqual(["A", "b", "c"]);
    // A selector with no symbol before it selects nothing.
    expect(drawn("\ufe0fA \ufe0f\n\ufe0f")).toEqual(["A", " ", "lineBreak"]);
    // Undrawn code points take no reveal time either: the pause and the next letter follow the last one drawn.
    const timeline = text2DRevealTimeline({ text: "A\u200b[pause=1]\u200bB", rich: true, appearModes: ["fade"], appearInterval: 0.1, appearDuration: 0.3 });
    expect([timeline.count, ...rounded(timeline.starts)]).toEqual([2, 0, 1.1]);
  });
});

describe("reveal pauses", () => {
  const timing = { rich: true, appearModes: ["fade"] as const, appearTransition: "linear" as const, appearInterval: 0.1, appearDuration: 0.3 };
  const timeline = (text: string, overrides: Timing = {}) => text2DRevealTimeline({ ...timing, appearModes: [...timing.appearModes], ...overrides, text });

  it("delays the character after a pause and every later one, adding pauses before one character together", () => {
    // H i, then 0.5 s, then " you", then 0.25 + 0.25 s, then "!".
    const hold = timeline("Hi[pause=0.5] [b]you[/b][pause=0.25][pause=0.25]!");
    expect(hold.count).toBe(7);
    expect(rounded(hold.starts)).toEqual([0, 0.1, 0.7, 0.8, 0.9, 1, 1.6]);
    expect(hold.duration).toBeCloseTo(1.9);
    // Through a line break and out of a style span, the pause still belongs to the next character.
    expect(rounded(timeline("A[pause=1]\nB").starts)).toEqual([0, 1.1]);
    expect(rounded(timeline("[b]A[pause=1][/b][img=icon]").starts)).toEqual([0, 1.1]);
    // Instant letters wait out the pause too.
    expect(timeline("A[pause=1]B", { appearModes: ["instant"] }).duration).toBeCloseTo(1.1);
  });

  it("lengthens the timeline by a trailing pause and does nothing with Appear Modes Off or nothing to reveal", () => {
    expect(timeline("AB[pause=1]").duration).toBeCloseTo(1.4);
    expect(timeline("A[pause=1]B", { appearModes: [] }).duration).toBe(0);
    expect(timeline("[pause=1]").duration).toBe(0);
    expect(text2DFormattedText("AB[pause=1]").pauses).toEqual(new Float64Array([0, 0, 1]));
    expect(text2DFormattedText("AB").pauses).toBeNull();
    expect(text2DFormattedText("A[pause=1]B", undefined, { rich: false }).pauses).toBeNull();
  });

  it("holds the reveal during a pause: the next letter neither starts nor shows until it ends", () => {
    // A starts at 0 and B at 1.1 s of a 1.4 s reveal.
    const hold = timeline("A[pause=1]B");
    const at = (seconds: number) => seconds / hold.duration;
    expect(text2DCharacterReveal(at(0.15), 0, hold, "linear")).toBeCloseTo(0.5);
    expect(text2DCharacterReveal(at(0.6), 0, hold, "linear")).toBe(1);
    expect(text2DCharacterReveal(at(0.6), 1, hold, "linear")).toBe(0);
    expect(text2DCharacterStarted(at(0.6), 1, hold)).toBe(false);
    expect(text2DCharacterStarted(at(1.15), 1, hold)).toBe(true);
    expect(text2DCharacterReveal(at(1.25), 1, hold, "linear")).toBeCloseTo(0.5);
    expect(text2DCharacterStarted(1, 1, hold)).toBe(true);
    expect(text2DCharacterStarted(0, 0, hold)).toBe(false);
  });

  it("sounds no letter during a pause and keeps a loop playing to the end of the timeline", () => {
    const properties = (play: string) => parseText2DProperties({
      text: "Hi[pause=0.5] [b]you[/b][pause=0.5]!", appearModes: ["fade"], appearInterval: 0.1, appearDuration: 0.3,
      appearSound: true, appearSoundAssetGuid: "beep", appearSoundPlay: play,
    }, { rich: true });
    expect(rounded(text2DAppearSoundPlan(properties("everyLetter"))!.times)).toEqual([0, 0.1, 0.8, 0.9, 1, 1.6]);
    expect(text2DAppearSoundPlan(properties("loop"))!.loop!.stop).toBeCloseTo(1.9);
    // A trailing pause keeps the loop going until Appear Finished.
    expect(text2DAppearSoundPlan({ ...properties("loop"), text: "AB[pause=1]" })!.loop!.stop).toBeCloseTo(1.4);
  });
});

describe("appear easing", () => {
  it("has exact hidden and revealed endpoints for every selectable curve", () => {
    for (const transition of TEXT2D_APPEAR_TRANSITIONS) {
      expect(sampleText2DAppearTransition(transition, 0), transition).toBe(0);
      expect(sampleText2DAppearTransition(transition, 1), transition).toBe(1);
      expect(sampleText2DAppearTransition(transition, NaN), transition).toBe(0);
    }
  });

  it("keeps a custom easing curve and reveals each letter from its table, hidden before it starts and shown once done", () => {
    const custom = parseText2DAppearProperties({ appearModes: ["fade"], appearTransition: "class:Raised" });
    expect(custom.appearTransition).toBe("class:Raised");
    expect(parseText2DAppearProperties({ appearModes: ["fade"], appearTransition: "class:" }).appearTransition).toBe("cubicOut");
    // Not baked: Linear. Letters start at 0, 0.1 and 0.2 s of a 0.5 s reveal, each for 0.3 s.
    expect(reveal(0.5, 1, 3, custom)).toBeCloseTo(0.5);
    try {
      // From 0.5 at Alpha 0 to 1 at Alpha 1.
      setCustomEasingCurves({ Raised: Array.from({ length: 129 }, (_, index) => 0.5 + index / 256) });
      expect(reveal(0.5, 1, 3, custom)).toBe(0.75);
      expect(reveal(0.5, 2, 3, custom)).toBeCloseTo(0.5 + 1 / 12);
      expect(reveal(0.2, 2, 3, custom)).toBe(0);
      expect(reveal(0.8, 0, 3, custom)).toBe(1);
      expect(sampleText2DAppearTransition("class:Raised", 0)).toBe(0.5);
    } finally { setCustomEasingCurves({}); }
  });

  it("samples the selected curve instead of treating all transitions as linear", () => {
    expect(sampleText2DAppearTransition("cubicOut", 0.25)).toBeCloseTo(0.578125);
    expect(sampleText2DAppearTransition("cubicInOut", 0.25)).toBeCloseTo(0.0625);
    expect(sampleText2DAppearTransition("cubicInOut", 0.75)).toBeCloseTo(0.9375);
    expect(sampleText2DAppearTransition("bounceOut", 0.5)).toBeCloseTo(0.765625);
    expect(sampleText2DAppearTransition("bounceOut", 1 / 2.75)).toBeCloseTo(1);
    expect(sampleText2DAppearTransition("backOut", 0.75)).toBeGreaterThan(1);
    expect(sampleText2DAppearTransition("elasticOut", 0.15)).toBeGreaterThan(1);
    expect(sampleText2DAppearTransition("instant", 0.01)).toBe(1);
  });

  it.each([
    // "Hi [b]you[/b]!" reveals H i _ y o u ! at 0.1 s steps; the space (index 2) is silent.
    { play: "everyLetter", offset: 0, times: [0, 0.1, 0.3, 0.4, 0.5, 0.6] },
    { play: "everyOtherLetter", offset: 0, times: [0, 0.3, 0.5] },
    { play: "everyThirdLetter", offset: 0.05, times: [0.05, 0.45] },
    { play: "everyFourthLetter", offset: 0, times: [0, 0.5] },
    { play: "once", offset: 0.25, times: [0.25] },
    { play: "unknown", offset: -1, times: [0, 0.1, 0.3, 0.4, 0.5, 0.6] },
  ])("schedules the appear sound for $play at offset $offset", ({ play, offset, times }) => {
    const plan = text2DAppearSoundPlan(parseText2DProperties({
      text: "Hi [b]you[/b]!", appearModes: ["fade"], appearInterval: 0.1, appearDuration: 0.3,
      appearSound: true, appearSoundAssetGuid: " beep ", appearSoundPlay: play, appearSoundOffset: offset,
    }, { rich: true }));
    expect(plan?.assetGuid).toBe("beep");
    expect(plan?.loop).toBeNull();
    expect(plan?.times.map((time) => Number(time.toFixed(6)))).toEqual(times);
  });

  it("loops until the last character has appeared and stays silent without a sound, a reveal or the toggle", () => {
    const base = {
      text: "A [img=icon]B", appearModes: ["fade"], appearInterval: 0.1, appearDuration: 0.3,
      appearSound: true, appearSoundAssetGuid: "beep", appearSoundPlay: "loop", appearSoundOffset: 0.1,
    };
    const plan = (overrides: Record<string, unknown>) =>
      text2DAppearSoundPlan(parseText2DProperties({ ...base, ...overrides }, { rich: true }));
    // Four characters: three 0.1 s intervals and a 0.3 s transition.
    const loop = plan({})!;
    expect(loop.times).toEqual([]);
    expect(loop.loop!.start).toBe(0.1);
    expect(loop.loop!.stop).toBeCloseTo(0.6);
    expect(plan({ appearSoundOffset: 0.7 })).toBeNull();
    // An inline image counts as a letter; characters that start together share one sound.
    expect(plan({ appearSoundPlay: "everyLetter", appearSoundOffset: 0 })!.times.map((t) => Number(t.toFixed(6)))).toEqual([0, 0.2, 0.3]);
    expect(plan({ appearSoundPlay: "everyLetter", appearInterval: 0 })!.times).toEqual([0.1]);
    expect(plan({ appearSound: false })).toBeNull();
    expect(plan({ appearSoundAssetGuid: null })).toBeNull();
    expect(plan({ appearModes: [] })).toBeNull();
    expect(plan({ text: "[b][/b]" })).toBeNull();
  });

  it("keeps custom Appear Mode Classes beside the built-in modes and lets Instant replace them all", () => {
    expect(parseText2DAppearProperties({ appearModes: ["fade", "class:Rise", "class: ", "class:Rise", 7, "class:Pop"] }).appearModes)
      .toEqual(["fade", "class:Rise", "class:Pop"]);
    expect(parseText2DAppearProperties({ appearModes: ["class:Rise", "instant"] }).appearModes).toEqual(["instant"]);
    expect(text2DCustomAppearModeClassId("class:Rise")).toBe("Rise");
    expect(text2DCustomAppearModeClassId("fade")).toBeNull();
    // A custom mode alone still gives the reveal a timeline.
    expect(duration(3, { appearModes: ["class:Rise"], appearInterval: 0.1, appearDuration: 0.3 })).toBeCloseTo(0.5);
  });

  it("lists the letters a reveal shows: no whitespace or line breaks, an image as a letter without a character", () => {
    expect(text2DShownLetters({ text: "A b\n[img=icon]C", rich: true, appearModes: ["fade"], appearInterval: 0.25 })).toEqual([
      { index: 0, character: "A", start: 0 }, { index: 2, character: "b", start: 0.5 },
      { index: 3, character: "", start: 0.75 }, { index: 4, character: "C", start: 1 },
    ]);
    // A pause delays the letters after it.
    expect(text2DShownLetters({ text: "A[pause=2] b", rich: true, appearModes: ["fade"], appearInterval: 0.25 })).toEqual([
      { index: 0, character: "A", start: 0 }, { index: 2, character: "b", start: 2.5 },
    ]);
    // Appear Modes Off has no timeline, so no letter is shown.
    expect(text2DShownLetters({ text: "Ab", rich: true, appearModes: [] })).toEqual([]);
  });

  it("reads scripted letter poses in whole strides and rests letters beyond or without them", () => {
    const poses = [1, 2, 3, 4, 5, 0.5, 0.25, 0.5, 0.75, -1, -2, 1, 1, 0, 7, 2, -0.5, 1];
    expect(parseText2DLetterPoses(poses)).toBe(poses);
    expect({ ...text2DLetterPoseAt(poses, 0) }).toEqual({
      offsetX: 1, offsetY: 2, scaleX: 3, scaleY: 4, rotation: 5, opacity: 0.5, tintR: 0.25, tintG: 0.5, tintB: 0.75,
    });
    // Opacity and Tint are clamped to 0..1; a letter the list does not reach is at rest, white.
    expect({ ...text2DLetterPoseAt(poses, 1) }).toMatchObject({ opacity: 1, tintR: 1, tintG: 0, tintB: 1 });
    expect({ ...text2DLetterPoseAt(poses, 2) }).toEqual({
      offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, tintR: 1, tintG: 1, tintB: 1,
    });
    // Six numbers per letter is the old, shorter stride: not whole poses.
    for (const malformed of [[1, 2, 3], [0, 0, 1, 1, 0, 1], [0, 0, 1, 1, 0, 1, 1, 1, Number.NaN], "poses", undefined]) {
      expect(parseText2DLetterPoses(malformed)).toEqual([]);
    }
    expect(parseText2DAppearProperties({ letterPoses: poses }).letterPoses).toBe(poses);
    expect(parseText2DAppearProperties({ letterPoses: [1] })).not.toHaveProperty("letterPoses");
  });
});
