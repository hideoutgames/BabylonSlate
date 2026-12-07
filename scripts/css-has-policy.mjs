// Finds `:has()` selectors that style something other than the element the `:has()` is on.
//
// A selector such as `.a:has(.b) > .c` (or Tailwind's `group-has-*`, `peer-has-*`, and `has-*:` followed by a
// child or descendant variant) makes Chromium restyle the whole document whenever any element or text node is
// added or removed anywhere, because every ancestor of the change might start or stop matching `.a:has(.b)`. On a
// large graph that is 100-150 ms per change. A `:has()` on the subject itself (`.a:has(.b)`) is cheap.
// Alternative: let the `:has()` element set a custom property its children read, or have the component that
// knows the state set a class or `data-*` attribute.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

export const HAS_POLICY_HINT =
  "`:has()` followed by a combinator restyles the whole document on every DOM insert or text change; " +
  "keep `:has()` on the styled element (set a custom property there that children read) or set a class or data attribute from the component.";

const SKIP_DIRECTORIES = new Set(["node_modules", "dist", ".cache", ".git", "test-results", "playwright-report", "coverage", ".vitepress"]);
const SCANNED_ROOTS = ["apps", "packages", "engine-content", "engine-plugins", "engine-extensions"];

function closingParen(text, open) {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length;
}

/**
 * Whether the compound holding the `:has(` that opens at `start` is followed by a combinator and more selector,
 * at its own level or at any level of `:is()`, `:where()`, `:not()` or `:has()` around it.
 */
function hasIsFollowedByCombinator(selector, start) {
  let depth = 0;
  for (let index = 0; index < start; index += 1) {
    if (selector[index] === "\\") index += 1;
    else if (selector[index] === "(") depth += 1;
    else if (selector[index] === ")") depth -= 1;
  }
  let index = closingParen(selector, start + 4) + 1;
  while (index < selector.length) {
    const char = selector[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "(") {
      index = closingParen(selector, index) + 1;
      continue;
    }
    if (char === "[") {
      index = selector.indexOf("]", index) + 1 || selector.length;
      continue;
    }
    if (char === ")") {
      // The group around the `:has()` ends; the compound that group sits in carries the `:has()` on.
      depth -= 1;
      index += 1;
      continue;
    }
    if (char === ",") {
      if (depth <= 0) return false;
      // Another argument of the group around the `:has()`: carry on after that group closes.
      let level = 0;
      index += 1;
      while (index < selector.length && !(selector[index] === ")" && level === 0)) {
        if (selector[index] === "(") level += 1;
        else if (selector[index] === ")") level -= 1;
        index += 1;
      }
      continue;
    }
    if (/[\s>+~]/.test(char)) {
      let next = index;
      while (next < selector.length && /[\s>+~]/.test(selector[next])) next += 1;
      if (next < selector.length && selector[next] !== "," && selector[next] !== ")") return true;
      index = next;
      continue;
    }
    index += 1;
  }
  return false;
}

/** Whether one selector (or selector list) uses `:has()` to style anything but the element it is on. */
export function isCostlyHasSelector(selector) {
  for (let index = selector.indexOf(":has("); index !== -1; index = selector.indexOf(":has(", index + 1)) {
    if (hasIsFollowedByCombinator(selector, index)) return true;
  }
  return false;
}

/** The costly `:has()` selectors in a stylesheet, with their 1-based lines. */
export function findCostlyCssSelectors(css) {
  const found = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  const preludes = /([^{};]+)\{/g;
  for (let match = preludes.exec(text); match; match = preludes.exec(text)) {
    const prelude = match[1].trim();
    if (!prelude.includes(":has(") || prelude.startsWith("@")) continue;
    if (isCostlyHasSelector(prelude)) {
      const offset = match.index + match[1].indexOf(prelude);
      found.push({ line: text.slice(0, offset).split("\n").length, selector: prelude.replace(/\s+/g, " ") });
    }
  }
  return found;
}

/** Splits a Tailwind class into its variants (outside brackets and parentheses). */
function tailwindVariants(token) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of token) {
    if (char === "[" || char === "(") depth += 1;
    if (char === "]" || char === ")") depth -= 1;
    if (char === ":" && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  return parts;
}

/** Whether a Tailwind class styles something other than the element its `has-*` variant tests. */
export function isCostlyTailwindClass(token) {
  const variants = tailwindVariants(token);
  let has = false;
  for (const variant of variants) {
    const bare = variant.replace(/^!/, "");
    if (/^(group|peer)-has-/.test(bare) || /(^|[^-\w])(group|peer)-has-/.test(bare)) return true;
    if (/^has-/.test(bare)) {
      has = true;
      continue;
    }
    if (bare.startsWith("[") && bare.includes(":has(")) {
      const selector = bare.slice(1, -1).replace(/_/g, " ").replace(/&/g, ".x");
      if (isCostlyHasSelector(selector)) return true;
    }
    // After a `has-*`, a variant that reaches children or descendants styles them from the `:has()`.
    if (has && (bare === "*" || bare === "**" || /^\[[^\]]*(&[_>+~]|[_>+~]&|&\s)/.test(bare))) return true;
  }
  return false;
}

/** The costly Tailwind classes in a source file, with their 1-based lines. */
export function findCostlyTailwindClasses(source) {
  const found = [];
  const lines = source.split("\n");
  lines.forEach((line, index) => {
    if (!line.includes("has-")) return;
    for (const token of line.split(/[\s"'`{}]+/)) {
      if (token.includes("has-") && token.includes(":") && isCostlyTailwindClass(token)) {
        found.push({ line: index + 1, selector: token });
      }
    }
  });
  return found;
}

async function* sourceFiles(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name) && entry.name !== "public") yield* sourceFiles(join(directory, entry.name));
    } else if (/\.(css|html|tsx|ts)$/.test(entry.name) && !/\.test\.tsx?$|\.d\.ts$/.test(entry.name)) {
      yield join(directory, entry.name);
    }
  }
}

/** Every costly `:has()` selector or class in the repository's own sources. */
export async function scanRepository(root) {
  const found = [];
  for (const scanned of SCANNED_ROOTS) {
    for await (const file of sourceFiles(join(root, scanned))) {
      const text = await readFile(file, "utf8");
      if (!text.includes("has")) continue;
      const path = relative(root, file);
      const css = file.endsWith(".css") ? findCostlyCssSelectors(text)
        : file.endsWith(".html") ? findCostlyCssSelectors(text.replace(/<\/?style[^>]*>/g, " "))
        : [];
      const classes = /\.(tsx|ts)$/.test(file) ? findCostlyTailwindClasses(text) : [];
      for (const entry of [...css, ...classes]) found.push({ path, ...entry });
    }
  }
  return found;
}
