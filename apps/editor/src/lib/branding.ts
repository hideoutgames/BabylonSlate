/**
 * Public paths of the Haptic wordmark with the chromatic fringes of haptic.no's title, copied from `engine-logos/` into
 * `public/branding/`: light ink for dark themes, dark ink for light ones.
 */
const BRAND_WORDMARKS = {
  dark: "branding/HapticWordmark-DarkMode.png",
  light: "branding/HapticWordmark-LightMode.png",
} as const;

export function publicAssetUrl(pathFromPublic: string): string {
  const base = import.meta.env.BASE_URL ?? "/";
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return `${prefix}${pathFromPublic.replace(/^\//, "")}`;
}

/** `scheme` is the theme's own (`themeColorScheme`). */
export function brandWordmarkSrc(scheme: keyof typeof BRAND_WORDMARKS): string {
  return publicAssetUrl(BRAND_WORDMARKS[scheme]);
}
