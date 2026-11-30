import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_MSDF_ATLAS_OPTIONS } from "./msdf-atlas-options";
import { generateMsdfAtlas } from "./msdf-atlas";

const folder = new URL("../../../../engine-content/fonts/Onest/", import.meta.url);

/**
 * The committed Onest atlas is this generator's output for the committed font with the recorded settings
 * (`engine-content/fonts/Onest/Source.txt`): regenerating gives the same JSON and PNG bytes. With
 * HAPTIC_WRITE_ONEST_MSDF=1 the test writes the files instead, for a deliberate generator change.
 */
describe("the committed Onest MSDF atlas", () => {
  it("is reproduced byte for byte from Onest-Latin-Variable.woff2 with the default options at weight 400", () => {
    const font = new Uint8Array(readFileSync(new URL("Onest-Latin-Variable.woff2", folder)));
    const { json, png } = generateMsdfAtlas(font, { ...DEFAULT_MSDF_ATLAS_OPTIONS, weight: 400, italic: false, pageName: "Onest-msdf.png" });
    if (process.env.HAPTIC_WRITE_ONEST_MSDF === "1") {
      writeFileSync(new URL("Onest-msdf.json", folder), json);
      writeFileSync(new URL("Onest-msdf.png", folder), png);
    }
    expect(Buffer.from(json).equals(readFileSync(new URL("Onest-msdf.json", folder)))).toBe(true);
    expect(Buffer.from(png).equals(readFileSync(new URL("Onest-msdf.png", folder)))).toBe(true);
  });
});
