import { publicAssetUrl } from "./branding";

/** Basis encode worker under Vite `BASE_URL` (GitHub Pages `/BabylonSlate/`). */
export function editorEncodeWorkerUrl(): string {
  return publicAssetUrl("basis/encode-worker.js");
}

/** Self-hosted KTX2 transcoder directory, always slash-terminated. */
export function editorKtx2PublicBase(): string {
  const base = publicAssetUrl("ktx2/");
  return base.endsWith("/") ? base : `${base}/`;
}

/** Self-hosted Draco glTF decoder directory, always slash-terminated. */
export function editorDracoPublicBase(): string {
  const base = publicAssetUrl("draco/");
  return base.endsWith("/") ? base : `${base}/`;
}

/** Self-hosted meshopt glTF decoder directory, always slash-terminated. */
export function editorMeshoptPublicBase(): string {
  const base = publicAssetUrl("meshopt/");
  return base.endsWith("/") ? base : `${base}/`;
}

/** Self-hosted directory of the rectangular lights' table, always slash-terminated. */
export function editorAreaLightsPublicBase(): string {
  const base = publicAssetUrl("area-lights/");
  return base.endsWith("/") ? base : `${base}/`;
}

/**
 * The notices exported games ship, served by the editor for Get Third-Party Notices in Play.
 * Absolute, because the game worker resolves relative URLs against its own script.
 */
export function editorThirdPartyNoticesUrl(): string {
  const path = publicAssetUrl("legal/THIRD-PARTY-NOTICES.txt");
  return typeof location === "undefined" ? path : new URL(path, location.href).href;
}
