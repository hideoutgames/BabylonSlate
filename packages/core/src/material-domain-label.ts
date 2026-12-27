/**
 * Each Material Domain as the Material editor's Domain row names it. Messages, pickers and filters read it here, so a
 * domain has one name everywhere.
 */
export const MATERIAL_DOMAIN_LABELS: Readonly<Record<"surface" | "landscape" | "postProcess" | "particle" | "text" | "decal" | "ui" | "portal", string>> = {
  surface: "Surface",
  landscape: "Landscape",
  postProcess: "Post-Process",
  particle: "Particle",
  text: "Text",
  decal: "Decal",
  ui: "User Interface",
  portal: "Portal",
};

/** A Material Domain's name (`postProcess` is Post-Process); an unknown domain is shown as stored. */
export function materialDomainLabel(domain: string): string {
  return (MATERIAL_DOMAIN_LABELS as Readonly<Record<string, string>>)[domain] ?? domain;
}
