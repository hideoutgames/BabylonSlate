import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/*
 * The code examples of the user docs, by a stable key: the page's path under `docs/`, the heading the block sits
 * under and its number under that heading, as `scripting/code.md › Timers › 1`. The docs examples test registers
 * how every key runs; area tests that run an example themselves read it here by the same key.
 */

const DOCS = fileURLToPath(new URL("../../../../docs/", import.meta.url));

/** The fence languages of code a reader may copy into a Code asset, an Execute Script body or an extension. */
const CODE_FENCES = new Set(["ts", "typescript", "js", "javascript", "tsx"]);

export type DocsCodeBlock = { key: string; page: string; heading: string; index: number; lang: string; text: string };

/** The code blocks of one page, in order. */
function pageBlocks(page: string): DocsCodeBlock[] {
  const lines = readFileSync(join(DOCS, page), "utf8").split("\n");
  const blocks: DocsCodeBlock[] = [];
  const counts = new Map<string, number>();
  let heading = "";
  let open: { lang: string; start: number } | null = null;
  lines.forEach((line, index) => {
    if (open) {
      if (!line.startsWith("```")) return;
      if (CODE_FENCES.has(open.lang)) {
        const number = (counts.get(heading) ?? 0) + 1;
        counts.set(heading, number);
        blocks.push({ key: `${page} › ${heading} › ${number}`, page, heading, index: number, lang: open.lang, text: `${lines.slice(open.start, index).join("\n")}\n` });
      }
      open = null;
      return;
    }
    const title = /^#{1,6} (.+)$/.exec(line);
    if (title) heading = title[1]!.trim();
    const fence = /^```(\S*)/.exec(line);
    if (fence) open = { lang: fence[1]!, start: index + 1 };
  });
  return blocks;
}

function markdownPages(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return markdownPages(path);
    return entry.name.endsWith(".md") ? [relative(DOCS, path).split("\\").join("/")] : [];
  });
}

/** Every code block of every page under `docs/`. */
export function docsCodeBlocks(): DocsCodeBlock[] {
  return markdownPages(DOCS).sort().flatMap(pageBlocks);
}

/** The text of the block with `key`; throws when the page has no such block. */
export function docsCodeBlock(key: string): string {
  const page = key.slice(0, key.indexOf(" › "));
  const block = pageBlocks(page).find((entry) => entry.key === key);
  if (!block) throw new Error(`docs/${page} has no code block ${key}.`);
  return block.text;
}
