import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { provideAreaLightTable } from "../area-light-table";

/**
 * The rectangular lights' table from the editor's public folder, in place before a test: a page loads it
 * (`area-light-table.ts`), which Node cannot. The Babylon test project loads this file (`setupFiles`).
 */
// By path, not `new URL(…, import.meta.url)`: in a test with a browser environment that address is the page's, not a file's.
const FILE = join(dirname(fileURLToPath(import.meta.url)), "../../../../apps/editor/public/area-lights/areaLightsLTC.bin");

export const areaLightTableFile = (): Uint8Array => new Uint8Array(readFileSync(FILE));

provideAreaLightTable(areaLightTableFile());
