import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { docsPinKey, githubHeadingSlug, type DocsIndex, type DocsNodeEntry } from "./docs-index-format.ts";

/**
 * The documentation index the editor reads from `docs/`: each node's page, summary and pin descriptions, the
 * component and asset type pages, and every other page's headings. Node and pin descriptions live only in the
 * node pages, so this is the editor's one source for them.
 */

/** Inline Markdown as the text a reader sees: no emphasis, code ticks, links, HTML tags or escapes. */
export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w_])_(?!\s)([^_]+?)_(?!\w)/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>])/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** The page's `key: value` frontmatter, unquoted. */
export function frontmatter(markdown: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(markdown);
  const values: Record<string, string> = {};
  if (!match) return values;
  for (const line of match[1]!.split(/\r?\n/)) {
    const entry = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (entry) values[entry[1]!] = entry[2]!.trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

/** The page's lines after its frontmatter, with fenced code blocks blanked so their lines read as nothing. */
function bodyLines(markdown: string): string[] {
  const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  let fenced = false;
  return body.split(/\r?\n/).map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return "";
    }
    return fenced ? "" : line;
  });
}

/** Cells of a Markdown table row, split on unescaped pipes; `\|` stays a pipe in the cell. */
function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

const TABLE_DIVIDER = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

interface PageTable {
  /** The `##` (or deeper) heading the table sits under, as plain text; empty before the first. */
  heading: string;
  header: string[];
  rows: string[][];
}

interface ParsedPage {
  title: string;
  /** The first paragraph after the title, as Markdown on one line; empty when a non-paragraph block comes first. */
  summary: string;
  headings: string[];
  tables: PageTable[];
}

/** Title, summary paragraph, headings and tables of one page. */
export function parsePage(markdown: string): ParsedPage {
  const lines = bodyLines(markdown);
  let title = "";
  let summary = "";
  const headings: string[] = [];
  const tables: PageTable[] = [];
  let heading = "";
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      const text = markdownToPlainText(headingMatch[2]!);
      if (headingMatch[1] === "#" && !title) {
        title = text;
        // The first block after the title is the summary when it is a paragraph.
        let next = index + 1;
        while (next < lines.length && lines[next]!.trim() === "") next++;
        const paragraph: string[] = [];
        while (next < lines.length && lines[next]!.trim() !== "" && !/^(#|\||>|[-*+] |\d+\. |<|:::)/.test(lines[next]!.trim())) {
          paragraph.push(lines[next]!.trim());
          next++;
        }
        summary = paragraph.join(" ");
      } else if (headingMatch[1] !== "#") {
        headings.push(text);
        heading = text;
      }
      continue;
    }
    if (line.trim().startsWith("|") && TABLE_DIVIDER.test(lines[index + 1] ?? "")) {
      const table: PageTable = { heading, header: tableCells(line).map(markdownToPlainText), rows: [] };
      index += 2;
      while (index < lines.length && lines[index]!.trim().startsWith("|")) {
        table.rows.push(tableCells(lines[index]!));
        index++;
      }
      index--;
      tables.push(table);
    }
  }
  return { title, summary, headings, tables };
}

/** A node page's summary, pin descriptions and section fragments. */
export function parseNodePage(markdown: string): Omit<DocsNodeEntry, "path"> {
  const page = parsePage(markdown);
  const pins: Record<string, string> = {};
  for (const table of page.tables) {
    const direction = table.heading === "Inputs" ? "in" : table.heading === "Outputs" ? "out" : null;
    if (!direction) continue;
    const pinColumn = table.header.indexOf("Pin");
    const descriptionColumn = table.header.indexOf("Description");
    if (pinColumn < 0 || descriptionColumn < 0) continue;
    for (const row of table.rows) {
      const label = markdownToPlainText(row[pinColumn] ?? "");
      const description = markdownToPlainText(row[descriptionColumn] ?? "");
      if (label && description) pins[docsPinKey(direction, label)] = description;
    }
  }
  return { summary: markdownToPlainText(page.summary), pins, sections: [...new Set(page.headings.map(githubHeadingSlug))] };
}

/** Heading and table-row labels of a page, each pointing at its heading's fragment. */
function pageAnchors(page: ParsedPage): Record<string, string> {
  const anchors: Record<string, string> = {};
  for (const table of page.tables) {
    if (!table.heading) continue;
    for (const row of table.rows) {
      // A row may name several settings at once: `Width, Height`.
      for (const label of markdownToPlainText(row[0] ?? "").split(/\s*,\s*/)) {
        const key = label.toLowerCase();
        if (key && !(key in anchors)) anchors[key] = githubHeadingSlug(table.heading);
      }
    }
  }
  const counts = new Map<string, number>();
  for (const heading of page.headings) {
    // Repeated headings get `-1`, `-2`, … as markdown-it-anchor numbers them.
    const base = githubHeadingSlug(heading);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const key = heading.toLowerCase();
    if (seen === 0 || !(key in anchors)) anchors[key] = seen === 0 ? base : `${base}-${seen}`;
  }
  return anchors;
}

/** `scripting/class/branch.md` → `/scripting/class/branch`; `scripting/index.md` → `/scripting/`. */
export function docsSitePath(relativeFile: string): string {
  const posix = relativeFile.split(path.sep).join("/");
  return `/${posix.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "")}`;
}

const NODE_PAGE = /^scripting\/([^/]+)\/(?!index\.md$)[^/]+\.md$/;

/** Every Markdown file under `docsRoot`, relative, with `/` separators, sorted. */
export function docsMarkdownFiles(docsRoot: string): string[] {
  return readdirSync(docsRoot, { recursive: true, encoding: "utf8" })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => file.endsWith(".md") && !file.split("/").some((part) => part.startsWith(".")))
    .sort();
}

/** Reads every page under `docsRoot` into the editor's documentation index. */
export function readDocsIndex(docsRoot: string): DocsIndex {
  const index: DocsIndex = { nodes: {}, components: {}, assets: {}, pages: {} };
  for (const file of docsMarkdownFiles(docsRoot)) {
    const markdown = readFileSync(path.join(docsRoot, file), "utf8");
    const meta = frontmatter(markdown);
    const sitePath = docsSitePath(file);
    const nodePage = NODE_PAGE.exec(file);
    if (nodePage && meta.node) {
      index.nodes[`${nodePage[1]}/${meta.node}`] = { path: sitePath, ...parseNodePage(markdown) };
      continue;
    }
    const page = parsePage(markdown);
    index.pages[sitePath] = { title: page.title, anchors: pageAnchors(page) };
    // One page may document several: `component: WaterOceanComponent, WaterLakeComponent`.
    for (const id of (meta.component ?? "").split(",").map((value) => value.trim()).filter(Boolean)) index.components[id] = sitePath;
    for (const type of (meta.asset ?? "").split(",").map((value) => value.trim()).filter(Boolean)) index.assets[type] = sitePath;
  }
  return index;
}
