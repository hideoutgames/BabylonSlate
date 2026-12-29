import type { PlaySourceCoverage } from "../services/play-session-types";

/** What prepared sources of Textures without requirements cover, which nobody saved since, for tests of a Play session. */
export const TEXTURE_COVERAGE: PlaySourceCoverage = { dependencies: new Map(), typeOf: () => "Texture", describe: (guids) => guids.join(", "), current: () => true };
