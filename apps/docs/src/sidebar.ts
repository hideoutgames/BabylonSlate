import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { githubHeadingSlug } from "./rewrite-repo-links";

export type SidebarItem = {
  text: string;
  link?: string;
  collapsed?: boolean;
  items?: SidebarItem[];
};

export type Sidebar = Record<string, SidebarItem[]>;

export const docsRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../docs",
);

/** Markdown file behind a site link (`/start/` → `start/index.md`). */
function fileForLink(link: string): string {
  const rel = link.replace(/^\//, "");
  return path.join(docsRoot, rel === "" || rel.endsWith("/") ? `${rel}index.md` : `${rel}.md`);
}

/** The page's `# Heading`, so sidebar labels follow the page. */
function pageTitle(link: string): string {
  const file = fileForLink(link);
  if (!existsSync(file)) {
    throw new Error(`Sidebar link ${link} has no page at ${path.relative(docsRoot, file)}.`);
  }
  const heading = readFileSync(file, "utf8").match(/^# (.+)$/m);
  return heading ? heading[1].trim() : link;
}

function page(link: string, text?: string): SidebarItem {
  return { text: text ?? pageTitle(link), link };
}

function section(text: string, dir: string, pages: string[]): SidebarItem {
  return {
    text,
    collapsed: true,
    items: [page(`/${dir}/`, "Overview"), ...pages.map((name) => page(`/${dir}/${name}`))],
  };
}

export type IndexGroup = { title: string; pages: SidebarItem[] };

/** The `## Group` headings of a reference folder's `index.md` and the folder pages linked under each. */
export function indexGroups(dir: string): IndexGroup[] {
  const source = readFileSync(path.join(docsRoot, dir, "index.md"), "utf8");
  const groups: IndexGroup[] = [];
  for (const line of source.split("\n")) {
    const heading = line.match(/^## (.+)$/);
    if (heading) {
      groups.push({ title: heading[1].trim(), pages: [] });
      continue;
    }
    for (const match of line.matchAll(/\[([^\]]+)\]\((?:\.\/)?([a-z0-9-]+)\.md\)/g)) {
      groups.at(-1)?.pages.push({ text: match[1].replace(/\*\*/g, ""), link: `/${dir}/${match[2]}` });
    }
  }
  return groups.filter((group) => group.pages.length);
}

/**
 * Sidebar for a reference folder, built from its `index.md`: every `## Group`
 * heading becomes a collapsed group holding the folder pages linked under it.
 */
function referenceSidebar(dir: string, title: string): SidebarItem[] {
  return [
    { text: title, link: `/${dir}/` },
    ...indexGroups(dir).map(({ title: text, pages }) => ({ text, collapsed: true, items: pages })),
  ];
}

/**
 * Sidebar for a node reference: one link per node family into the graph's
 * index. Listing every node would repeat hundreds of links in every page.
 */
function nodeGraphSidebar(dir: string, title: string): SidebarItem[] {
  return [
    { text: "Scripting", link: "/scripting/" },
    {
      text: title,
      link: `/${dir}/`,
      items: indexGroups(dir).map(({ title: text }) => ({ text, link: `/${dir}/#${githubHeadingSlug(text)}` })),
    },
  ];
}

export const NODE_GRAPHS = [
  { dir: "scripting/class", title: "Class Nodes" },
  { dir: "scripting/material", title: "Material Nodes" },
  { dir: "scripting/particle", title: "Particle Graph Nodes" },
  { dir: "scripting/animation", title: "Animation Graph Nodes" },
  { dir: "scripting/behaviour-tree", title: "Behaviour Tree Nodes" },
] as const;

function guideSidebar(): SidebarItem[] {
  return [
    {
      text: "Get Started",
      items: [
        page("/start/", "Overview"),
        ...["install", "first-project", "units", "editor-tour", "gestures", "shortcuts"].map((name) =>
          page(`/start/${name}`),
        ),
      ],
    },
    section("Editor", "editor", ["content-browser", "importing", "search", "undo-and-saving", "settings", "color-palettes", "documentation"]),
    section("Projects", "projects", ["storage", "plugins", "extensions", "dialogue", "source-control"]),
    section("Scenes", "scenes", ["actors", "prefabs", "streaming", "scene-layers", "landscape", "timeline"]),
    section("Scripting", "scripting", [
      "classes",
      "code",
      "engine-functions",
      "component-members",
      "variables",
      "functions",
      "events",
      "event-dispatchers",
      "pin-types",
      "object-lifetime",
      "interfaces",
      "structures-and-enums",
      "curves-and-ranges",
      "random-numbers",
      "tags",
      "data",
      "save-games",
      "game-instance",
      "scene-scripts",
      "editor-scripting",
      "typescript",
      "diagnostics",
    ]),
    section("Graphics", "graphics", [
      "lighting",
      "shadows",
      "cameras",
      "sky-and-fog",
      "post-processing",
      "pixel-art",
      "materials",
      "water",
      "particles",
      "render-targets",
      "models",
      "geometry",
    ]),
    section("Physics", "physics", ["collision", "movement", "constraints"]),
    section("Audio", "audio", ["mixing", "spatial-audio"]),
    section("2D", "2d", ["sprites", "tilemaps"]),
    section("AI", "ai", ["behaviour-trees", "navigation"]),
    section("Input", "input", ["mouse-look", "rebinding"]),
    section("Debugging", "debugging", ["console", "profiler"]),
    section("Publishing", "publishing", ["preview-build", "web-hosting"]),
    {
      text: "Reference",
      items: [
        { text: "Components", link: "/components/" },
        { text: "Assets", link: "/assets/" },
        ...NODE_GRAPHS.map(({ dir, title }) => ({ text: title, link: `/${dir}/` })),
      ],
    },
  ];
}

export function docsSidebar(): Sidebar {
  const sidebar: Sidebar = {
    "/components/": referenceSidebar("components", "Components"),
    "/assets/": referenceSidebar("assets", "Assets"),
  };
  for (const { dir, title } of NODE_GRAPHS) {
    sidebar[`/${dir}/`] = nodeGraphSidebar(dir, title);
  }
  sidebar["/"] = guideSidebar();
  return sidebar;
}

export function collectSidebarLinks(items: SidebarItem[]): string[] {
  const links: string[] = [];
  for (const item of items) {
    if (item.link) {
      links.push(item.link);
    }
    if (item.items) {
      links.push(...collectSidebarLinks(item.items));
    }
  }
  return links;
}
