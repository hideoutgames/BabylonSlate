import { humanizePropertyLabel } from "@haptic/editor-kit";
import { paletteWeight } from "./graph-connect";
import type { PaletteNode } from "./graph-types";

const compact = (text: string) => text.toLowerCase().replace(/\s+/g, "");
const wordsOf = (text: string) =>
  text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const startsAnyWord = (words: readonly string[], word: string) =>
  words.some((candidate) => candidate.startsWith(word));

/** Search tiers, best first; a node outside every tier is dropped. */
const MATCH = {
  exactTitle: 0,
  titlePrefix: 1,
  wordPrefixes: 2,
  wordsInTitle: 3,
  alias: 4,
  detail: 5,
} as const;

/**
 * Ranks nodes for a typed query: exact title, title prefix, every query word
 * starting a title word, every query word inside the title (any order), alias,
 * then category or description. Within a tier the learned score (Add Node
 * history, `learnedScores` by row id) comes first, then the row's `weight`,
 * then the given order.
 */
export function searchPaletteNodes(
  nodes: readonly PaletteNode[],
  query: string,
  learnedScores?: ReadonlyMap<string, number>,
): PaletteNode[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...nodes];
  const formula = compact(needle);
  const symbolsOnly = /^[^\p{L}\p{N}\s]+$/u.test(formula);
  const queryWords = needle.split(/\s+/);

  const tierOf = (node: PaletteNode): number | null => {
    if (!symbolsOnly) {
      // Spaces are optional against the Title Case title, so `BeginPlay`
      // finds Event Begin Play.
      const title = compact(node.title);
      if (title === formula) return MATCH.exactTitle;
      if (title.startsWith(formula)) return MATCH.titlePrefix;
      const titleWords = wordsOf(node.title);
      if (queryWords.every((word) => startsAnyWord(titleWords, word))) {
        return MATCH.wordPrefixes;
      }
      if (queryWords.every((word) => title.includes(word))) return MATCH.wordsInTitle;
    }
    const aliasMatch = node.searchAliases?.some((alias) => {
      const normalized = compact(alias);
      return symbolsOnly ? normalized === formula : normalized.includes(formula);
    });
    if (aliasMatch) return MATCH.alias;
    if (symbolsOnly) return null;
    const detail = `${node.title} ${node.category} ${humanizePropertyLabel(node.category)} ${node.description ?? ""}`.toLowerCase();
    if (detail.includes(needle)) return MATCH.detail;
    if (queryWords.length > 1) {
      const detailWords = wordsOf(detail);
      if (queryWords.every((word) => startsAnyWord(detailWords, word))) return MATCH.detail;
    }
    return null;
  };

  const ranked: Array<{ node: PaletteNode; tier: number; learned: number; weight: number; order: number }> = [];
  nodes.forEach((node, order) => {
    const tier = tierOf(node);
    if (tier !== null) {
      ranked.push({ node, tier, learned: learnedScores?.get(node.id) ?? 0, weight: paletteWeight(node), order });
    }
  });
  return ranked
    .sort((a, b) => a.tier - b.tier || b.learned - a.learned || b.weight - a.weight || a.order - b.order)
    .map((entry) => entry.node);
}
