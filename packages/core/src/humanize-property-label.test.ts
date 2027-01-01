import { describe, expect, it } from "vitest";
import { formatEventMemberName, formatEventTitle, formatMemberName, humanizePropertyLabel, lowercaseShortPrepositions } from "./humanize-property-label";

describe("lowercaseShortPrepositions", () => {
  it("lowercases to, by, of, at, for, per, via and as after the first word, the last word included", () => {
    expect(lowercaseShortPrepositions("Convert To Color")).toBe("Convert to Color");
    expect(lowercaseShortPrepositions("Cast To")).toBe("Cast to");
    expect(lowercaseShortPrepositions("Get All Actors Of Class")).toBe("Get All Actors of Class");
    expect(lowercaseShortPrepositions("Sort Array By Field")).toBe("Sort Array by Field");
    expect(lowercaseShortPrepositions("Look At")).toBe("Look at");
    expect(lowercaseShortPrepositions("Wait For Load Handle")).toBe("Wait for Load Handle");
    expect(lowercaseShortPrepositions("Pixels Per Unit")).toBe("Pixels per Unit");
    expect(lowercaseShortPrepositions("Route Via Portal")).toBe("Route via Portal");
    expect(lowercaseShortPrepositions("Use As Project Default")).toBe("Use as Project Default");
  });

  it("keeps a first word, longer words, in and on, and words that only contain a preposition", () => {
    expect(lowercaseShortPrepositions("To String")).toBe("To String");
    expect(lowercaseShortPrepositions("For Each Loop")).toBe("For Each Loop");
    expect(lowercaseShortPrepositions("Vector2 From Vector3")).toBe("Vector2 From Vector3");
    expect(lowercaseShortPrepositions("Fade In")).toBe("Fade In");
    expect(lowercaseShortPrepositions("Event On Hit")).toBe("Event On Hit");
    expect(lowercaseShortPrepositions("Total Byte Count")).toBe("Total Byte Count");
    expect(lowercaseShortPrepositions("Atlas Size")).toBe("Atlas Size");
  });
});

describe("humanizePropertyLabel", () => {
  it("writes short prepositions of a key in lowercase, as hand-written names do", () => {
    expect(humanizePropertyLabel("fieldOfView")).toBe("Field of View");
    expect(humanizePropertyLabel("pixels_per_unit")).toBe("Pixels per Unit");
    expect(humanizePropertyLabel("actorsToIgnore")).toBe("Actors to Ignore");
    expect(humanizePropertyLabel("toString")).toBe("To String");
    expect(humanizePropertyLabel("move to target")).toBe("Move to Target");
  });

  it("keeps the in, on, and, or and articles an author wrote in lowercase in a Title Case name", () => {
    expect(humanizePropertyLabel("Search in")).toBe("Search in");
    expect(humanizePropertyLabel("Less or Equal")).toBe("Less or Equal");
    expect(humanizePropertyLabel("Fade In")).toBe("Fade In");
    // Typed all in lowercase, or split from a key, every word is capitalized.
    expect(humanizePropertyLabel("fade in")).toBe("Fade In");
    expect(humanizePropertyLabel("searchIn")).toBe("Search In");
  });

  it("hyphenates Post-Process and Post-Processing", () => {
    expect(humanizePropertyLabel("postProcessing")).toBe("Post-Processing");
    expect(humanizePropertyLabel("1d")).toBe("1D");
    expect(humanizePropertyLabel("Color (sRGB)")).toBe("Color (sRGB)");
    expect(humanizePropertyLabel("1d Number")).toBe("1D Number");
    expect(humanizePropertyLabel("2DPostProcessingPanel")).toBe("2D Post-Processing Panel");
    expect(humanizePropertyLabel("postProcessMaterial")).toBe("Post-Process Material");
  });

  it("reads an accented, Greek or Cyrillic letter and an apostrophe as part of its word", () => {
    expect(humanizePropertyLabel("größe")).toBe("Größe");
    expect(humanizePropertyLabel("Écran")).toBe("Écran");
    expect(humanizePropertyLabel("maxHöhe")).toBe("Max Höhe");
    expect(humanizePropertyLabel("dørÅpen")).toBe("Dør Åpen");
    expect(humanizePropertyLabel("скоростьБега")).toBe("Скорость Бега");
    expect(formatMemberName("naïveCount")).toBe("Naïve Count");
    // A letter alone is a symbol.
    expect(humanizePropertyLabel("π")).toBe("π");
    // An apostrophe too: what follows one starts no word.
    expect(humanizePropertyLabel("player's health")).toBe("Player's Health");
    expect(formatEventTitle("on tür geöffnet")).toBe("Event On Tür Geöffnet");
  });

  it("keeps the capitals of an acronym it does not know, and of a name typed in capitals", () => {
    expect(humanizePropertyLabel("HRTF")).toBe("HRTF");
    expect(humanizePropertyLabel("CEL Shading")).toBe("CEL Shading");
    expect(humanizePropertyLabel("HP")).toBe("HP");
    expect(humanizePropertyLabel("maxHP")).toBe("Max HP");
    expect(humanizePropertyLabel("hp")).toBe("Hp");
  });

  it("capitalizes no symbol, no script without capitals for titles and no letter whose capital is two", () => {
    // Micro, not mega, and lambda, not its capital.
    for (const symbol of ["µs", "μs", "λ1", "θ", "Δx", "αblend"]) expect(humanizePropertyLabel(symbol)).toBe(symbol);
    expect(formatMemberName("wait_µs")).toBe("Wait µs");
    // Georgian writes a title without capitals; ß has none of its own.
    expect(humanizePropertyLabel("სიჩქარე")).toBe("სიჩქარე");
    expect(humanizePropertyLabel("ßwert")).toBe("ßwert");
    // The same of an Armenian ligature and of Greek letters with an iota below.
    for (const word of ["ևս", "ᾳδω", "ᾠδή", "ᾗτα"]) expect(humanizePropertyLabel(word)).toBe(word);
    // Whole words of an alphabet with capitals still take one.
    expect(["скорость", "ταχύτητα", "élan", "ходьба и бег"].map(humanizePropertyLabel)).toEqual(["Скорость", "Ταχύτητα", "Élan", "Ходьба и Бег"]);
  });

  it("capitalizes the word after a name's first letter and an apostrophe, and none in a contraction", () => {
    expect(["o'brien", "l'écran d’or", "D'artagnan"].map(humanizePropertyLabel)).toEqual(["O'Brien", "L'Écran D’Or", "D'Artagnan"]);
    expect(["i'll wait", "x's place", "don't move", "enemy's o'clock"].map(humanizePropertyLabel)).toEqual(["I'll Wait", "X's Place", "Don't Move", "Enemy's O'Clock"]);
  });

  it("writes iOS and macOS as one word, as the platform lists do", () => {
    expect(["iOS", "macOS", "macOS Signing", "Notarized macOS game"].map(humanizePropertyLabel)).toEqual(["iOS", "macOS", "macOS Signing", "Notarized macOS Game"]);
    expect(formatMemberName("onIOS")).toBe("On iOS");
  });

  it("leaves a name typed all in capitals as it was typed, its short words included", () => {
    for (const name of ["GO TO DOOR", "HP PER HIT", "SRGB", "BY", "ÉCRAN À GAUCHE"]) {
      expect(humanizePropertyLabel(name)).toBe(name);
      expect(formatMemberName(name)).toBe(name);
    }
    expect(humanizePropertyLabel("GO_TO_DOOR")).toBe("GO TO DOOR");
    expect(formatEventTitle("GO TO DOOR")).toBe("Event GO TO DOOR");
    // One capitalized word in a name is no reason to: the rest is Title Case.
    expect(humanizePropertyLabel("Go TO Door")).toBe("Go to Door");
    expect(humanizePropertyLabel("HP To Restore")).toBe("HP to Restore");
  });

  it("formats an event's title the same way", () => {
    expect(formatEventTitle("onSwitchedTo")).toBe("Event On Switched to");
    expect(formatEventTitle("Go To Door")).toBe("Event Go to Door");
  });
});

describe("formatEventMemberName", () => {
  it.each(["x2UI", "p1HP", "connect p2P", "send a0ID", "On p1UI", "x64OS", "on2FA", "HPÄsZ", "Event event to door", "Open Door_2", "Player 1HP"])(
    "gives a name it has formatted back as it is, so an event and its Calls keep one name: %s", (typed) => {
      const name = formatEventMemberName(typed);
      expect(formatEventMemberName(name)).toBe(name);
    });

  it("settles every name put together from words, capitals, digits, prepositions and separators", () => {
    const parts = ["Event", "event", " ", "_", "-", "to", "To", "by", "a", "B", "HP", "UI", "ID", "x", "1", "2", "_1", "$", "é", "door", "Event "];
    let seed = 7;
    const next = (below: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % below;
    const unsettled = Array.from({ length: 5000 }, () => Array.from({ length: 1 + next(12) }, () => parts[next(parts.length)]).join(""))
      .filter((typed) => formatEventMemberName(formatEventMemberName(typed)) !== formatEventMemberName(typed));
    expect(unsettled).toEqual([]);
  });
});

describe("formatMemberName", () => {
  it("capitalizes every word of a Code member's name, so graphs and Play keep calling it by that name", () => {
    expect(formatMemberName("openBy")).toBe("Open By");
    expect(formatMemberName("spawnedAt")).toBe("Spawned At");
    expect(formatMemberName("health")).toBe("Health");
    // A unit's name, not the one every object carries.
    expect(formatMemberName("buildConstructor")).toBe("Build Constructor");
  });
});

it.each([["hohé2d", "Hohé 2D"], ["высота2d", "Высота 2D"], ["näheW3d", "Nähe W 3D"], ["view2d", "View 2D"]])("splits 2D and 3D off a word of any alphabet: %s reads %s", (typed, shown) => {
  expect([humanizePropertyLabel(typed), formatMemberName(typed)]).toEqual([shown, shown]);
});
