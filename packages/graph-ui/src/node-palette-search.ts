import { humanizePropertyLabel } from "@haptic/editor-kit";
import { paletteWeight } from "./graph-connect";
import type { PaletteNode } from "./graph-types";

/** Without what may stand between words: a space, or the underscore of a name such as Blend_Overlay. */
const compact = (text: string) => text.toLowerCase().replace(/(?<=\S)[\s_]+(?=\S)/g, "");
const wordsOf = (text: string) =>
  text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const startsAnyWord = (words: readonly string[], word: string) =>
  words.some((candidate) => candidate.startsWith(word));

/** Search tiers, best first; a node outside every tier is dropped. */
const MATCH = {
  exactTitle: 0,
  exactAlias: 1,
  titlePrefix: 2,
  wordPrefixes: 3,
  aliasWords: 4,
  wordsInTitle: 5,
  detail: 6,
} as const;

/** Query words this short match only the start of a word, so `if` never matches inside `Shift`. */
const SHORT_WORD = 3;

/** How well a node matches a typed query, as a `MATCH` tier; null when it does not. */
function matcherFor(needle: string): (node: PaletteNode) => number | null {
  const formula = compact(needle);
  const symbolsOnly = /^[^\p{L}\p{N}\s]+$/u.test(formula);
  // An underscore may be part of a name (Door_2) or stand between two words (Blend_Overlay): either reading finds it.
  const readings = [needle.split(/\s+/), ...(needle.includes("_") ? [needle.split(/[\s_]+/).filter(Boolean)] : [])];
  const everyWord = (fits: (word: string) => boolean) => readings.some((words) => words.length > 0 && words.every(fits));
  const inside = (text: string, words: readonly string[], word: string) =>
    word.length > SHORT_WORD ? text.includes(word) : startsAnyWord(words, word);

  return (node) => {
    const aliases = node.searchAliases ?? [];
    if (symbolsOnly) return aliases.some((alias) => compact(alias) === formula) ? MATCH.exactAlias : null;
    // Spaces are optional against the Title Case title, so `BeginPlay`
    // finds Event Begin Play.
    const title = compact(node.title), spelled = node.title.toLowerCase().replace(/\s+/g, "");
    if (title === formula) return MATCH.exactTitle;
    if (aliases.some((alias) => compact(alias) === formula)) return MATCH.exactAlias;
    if (title.startsWith(formula)) return MATCH.titlePrefix;
    const titleWords = wordsOf(node.title);
    if (everyWord((word) => startsAnyWord(titleWords, word))) return MATCH.wordPrefixes;
    if (aliases.some((alias) => {
      const aliasWords = wordsOf(alias);
      return everyWord((word) => startsAnyWord(aliasWords, word));
    })) return MATCH.aliasWords;
    if (everyWord((word) => inside(word.includes("_") ? spelled : title, titleWords, word))) return MATCH.wordsInTitle;
    const detail = `${node.title} ${node.category} ${humanizePropertyLabel(node.category)} ${node.description ?? ""}`.toLowerCase();
    const detailWords = wordsOf(detail);
    if (needle.length > SHORT_WORD && detail.includes(needle)) return MATCH.detail;
    if (everyWord((word) => startsAnyWord(detailWords, word))) return MATCH.detail;
    return null;
  };
}

/** The best of `candidates` for a typed query, when it matches better than every one of `shown`; learned scores and order do not count. */
export function betterPaletteMatch(
  candidates: readonly PaletteNode[], shown: readonly PaletteNode[], query: string,
): PaletteNode | undefined {
  const needle = query.trim().toLowerCase();
  if (!needle) return undefined;
  const tierOf = matcherFor(needle);
  let best: PaletteNode | undefined;
  let bestTier = Math.min(...shown.map((node) => tierOf(node) ?? Infinity));
  for (const node of candidates) {
    const tier = tierOf(node);
    if (tier !== null && tier < bestTier) { best = node; bestTier = tier; }
  }
  return best;
}

/**
 * Ranks nodes for a typed query, best first:
 * 1. the title is the query (spaces and underscores optional);
 * 2. an alias is the query (`if` for Branch, `to int` for Parse Int), so a name another tool uses wins over titles
 *    that merely contain its words;
 * 3. the title starts with the query;
 * 4. every query word starts a title word;
 * 5. every query word starts a word of one alias (never inside one: `print` does not find `footprint`);
 * 6. every query word is inside the title, a word of three letters or fewer only at the start of a title word;
 * 7. the query (over three letters) is in the title, category or description, or every query word starts a word there.
 * Within a tier the learned score (Add Node history, `learnedScores` by row id) comes first, then the row's `weight`,
 * then the given order. A query of symbols only (`+`, `?:`) matches aliases exactly and nothing else.
 */
export function searchPaletteNodes(
  nodes: readonly PaletteNode[],
  query: string,
  learnedScores?: ReadonlyMap<string, number>,
): PaletteNode[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...nodes];
  const tierOf = matcherFor(needle);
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
