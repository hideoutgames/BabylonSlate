let version = "";

/**
 * The build a page's fixed-name runtime files (decoders, sky pictures) belong to: a web game's build id, which its
 * page names. Set before the first Engine; empty everywhere else.
 */
export function setHostedFileVersion(value: string): void {
  version = value;
}

/**
 * The URL to load a file from that keeps its name across versions of a game. A browser may reuse such a file for as
 * long as it likes, so a web game's build asks for its own by `?v=`.
 */
export function hostedFileUrl(url: string): string {
  return version ? `${url}?v=${encodeURIComponent(version)}` : url;
}
