import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codeCell, type CoreState, type MarkdownIt } from "./engine-functions";

/** An engine class whose objects Code reaches on a reference (`apps/editor/src/lib/code-object-manifest.json`). */
export type ObjectClass = {
  classId: string;
  /** Its name in Code. */
  name: string;
  /** An engine component, which has a page of its own; the others are objects engine functions and members give. */
  component?: boolean;
  members: Array<{
    /** Its name in graphs. */
    title: string;
    name: string;
    type: string;
    readOnly?: boolean;
    /** A function's parameters; absent for a variable. */
    params?: Array<{ name: string; type: string; optional?: boolean }>;
    async?: boolean;
  }>;
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The page that lists them, relative to `docs/`. */
export const COMPONENT_MEMBERS_PAGE = "scripting/component-members.md";

/** The manifest the editor's Code member test keeps in step with the members Code has. */
export function readObjectClasses(): ObjectClass[] {
  return JSON.parse(readFileSync(path.join(repoRoot, "apps/editor/src/lib/code-object-manifest.json"), "utf8")) as ObjectClass[];
}

/** A component's page: its path relative to `components/` and its title. */
export type ComponentPage = { path: string; title: string };

/** Each page under `components/` by the class ids its `component:` frontmatter names. */
export function componentPagesByClass(docsRoot: string): Map<string, ComponentPage> {
  const folder = path.join(docsRoot, "components"), pages = new Map<string, ComponentPage>();
  for (const file of readdirSync(folder)) {
    if (!file.endsWith(".md")) continue;
    const text = readFileSync(path.join(folder, file), "utf8");
    const title = /^# (.+)$/m.exec(text)?.[1]?.trim() ?? "";
    for (const classId of /^---\n(?:.*\n)*?component: "?([^"\n]+)"?\n/.exec(text)?.[1]?.split(",") ?? []) pages.set(classId.trim(), { path: file, title });
  }
  return pages;
}

/** `Rich Text 2D Letter` for a class with no page. */
function classTitle(classId: string): string {
  return classId.replace(/([a-z])([A-Z\d])/g, "$1 $2").replace(/(\dD)([A-Z])/g, "$1 $2");
}

function memberRow(member: ObjectClass["members"][number]): string {
  const call = member.params ? `${member.name}(${member.params.map((param) => `${param.name}${param.optional ? "?" : ""}: ${param.type}`).join(", ")})` : member.name;
  const type = `\`${codeCell(member.async ? `Promise<${member.type}>` : member.type)}\``;
  return `| ${member.title} | \`${codeCell(call)}\` | ${type}${member.readOnly ? ", read-only" : ""} |`;
}

/** The heading of a class's section: its page's title, else its name in words. */
export function classHeading(entry: ObjectClass, pages: ReadonlyMap<string, ComponentPage>): string {
  return pages.get(entry.classId)?.title ?? classTitle(entry.classId);
}

/**
 * The Component Members reference page: per component, in the order of their names, its class in Code and a row for each
 * variable and function its graph nodes have. Generated from the manifest; `component-members.test.ts` keeps the
 * committed page equal to it.
 */
export function componentMembersPage(classes: readonly ObjectClass[], pages: ReadonlyMap<string, ComponentPage>): string {
  const lines = [
    "# Component Members",
    "",
    "What a [Code](code.md) class has on a reference to each engine component: every variable its **Get** and **Set** nodes have, and every function its **Call** nodes run. [Components in code](code.md#components-in-code) explains how to get a reference and what the members do.",
    "",
    "**In graphs** is the name nodes show, and **In code** the member. A function takes the node's inputs in order and returns its output, or an object with a field per output.",
    "",
    "Every component also has the functions that act on any component, such as `setVisibility` and `getComponentRelativeLocation`: those [Engine Functions](engine-functions.md) marks as members of ActorComponent.",
    "",
    "This page is generated from the engine's nodes, so it always matches the engine.",
  ];
  const section = (entry: ObjectClass) => {
    const page = pages.get(entry.classId);
    lines.push("", `## ${classHeading(entry, pages)}`, "", entry.component
      ? `Class: \`${entry.name}\`.${page ? ` See [${page.title}](../components/${page.path}).` : ""}`
      : `Type: \`${entry.name}\`.`);
    if (entry.members.length === 0) lines.push("", "It has no members of its own, only those of every component.");
    else lines.push("", "| In graphs | In code | Type |", "| --- | --- | --- |", ...entry.members.map(memberRow));
  };
  const sorted = [...classes].sort((a, b) => classHeading(a, pages).localeCompare(classHeading(b, pages), "en", { numeric: true }));
  sorted.filter((entry) => entry.component).forEach(section);
  sorted.filter((entry) => !entry.component).forEach(section);
  return `${lines.join("\n")}\n`;
}

/** A heading's fragment, as VitePress makes it. */
function fragment(heading: string): string {
  const slug = heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return /^\d/.test(slug) ? `_${slug}` : slug;
}

/**
 * On a component's page, an **In code** line after the page's summary: the component's class in Code, linked to its
 * section of the Component Members page.
 */
export function installComponentMemberLines(md: MarkdownIt, classes: readonly ObjectClass[], pages: ReadonlyMap<string, ComponentPage>): void {
  const byClass = new Map(classes.map((entry) => [entry.classId, entry]));
  md.core.ruler.push("haptic_component_member_line", (state: CoreState) => {
    const component = state.env.frontmatter?.component;
    if (typeof component !== "string" || !/^components\/[^/]+\.md$/.test(state.env.relativePath ?? "")) return;
    const entries = component.split(",").flatMap((classId) => byClass.get(classId.trim()) ?? []);
    if (entries.length === 0) return;
    const { tokens } = state;
    const titleEnd = tokens.findIndex((token) => token.type === "heading_close" && token.tag === "h1");
    const summaryEnd = tokens.findIndex((token, index) => index > titleEnd && token.type === "paragraph_close");
    const html = new state.Token("html_block", "", 0);
    const links = entries.map((entry) => `<a href="../scripting/component-members#${fragment(classHeading(entry, pages))}"><code>${entry.name}</code></a>`);
    html.content = `<p class="haptic-engine-function"><strong>In code</strong>: ${links.join(", ")}</p>\n`;
    tokens.splice((summaryEnd >= 0 ? summaryEnd : titleEnd) + 1, 0, html);
  });
}
