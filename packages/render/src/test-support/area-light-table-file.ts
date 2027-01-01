import { readFileSync } from "node:fs";
import { provideAreaLightTable } from "../area-light-table";

/**
 * The rectangular lights' table from the editor's public folder, in place before a test: a page loads it
 * (`area-light-table.ts`), which Node cannot. The Babylon test project loads this file (`setupFiles`).
 */
export const areaLightTableFile = (): Uint8Array => new Uint8Array(readFileSync(new URL("../../../../apps/editor/public/area-lights/areaLightsLTC.bin", import.meta.url)));

provideAreaLightTable(areaLightTableFile());
