import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { docsNodeKey, docsPinKey, githubHeadingSlug } from "./docs-index-format.ts";
import {
  docsSitePath,
  frontmatter,
  markdownToPlainText,
  parseNodePage,
  parsePage,
  readDocsIndex,
} from "./docs-index.ts";
import { docsIndexModuleSource } from "./vite-docs-index.ts";

const NODE_PAGE = `---
node: flow.branch
---

# Branch

Runs **True** or *False* by a [Condition](../pin-types.md#bool) \`bool\`.
Second line of the same paragraph.

A second paragraph that is not the summary.

![Branch](/node-previews/branch.svg)

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec | Runs the node. |
| Condition | Boolean | Which way to go: \\| piped. |
| Silent | Boolean |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| True | Exec | Runs when the Condition is set. |

\`\`\`ts
# Not a heading
| Pin | Type | Description |
| --- | --- | --- |
| Fake | Exec | Never read. |
\`\`\`
`;

describe("docs page parsing", () => {
  it("reads a node page's first paragraph and each pin row's Description cell", () => {
    expect(parseNodePage(NODE_PAGE)).toEqual({
      summary: "Runs True or False by a Condition bool. Second line of the same paragraph.",
      pins: {
        "in:In": "Runs the node.",
        "in:Condition": "Which way to go: | piped.",
        "out:True": "Runs when the Condition is set.",
      },
      sections: ["inputs", "outputs"],
    });
  });

  it("leaves the summary empty when the title is followed by something other than a paragraph", () => {
    expect(parsePage("# Title\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n").summary).toBe("");
    expect(parsePage("# Title\n\n- item\n").summary).toBe("");
    expect(parsePage("# Title\n\n::: tip\nText\n:::\n").summary).toBe("");
  });

  it("collects headings and tables, skipping fenced code", () => {
    const page = parsePage(NODE_PAGE);
    expect(page.title).toBe("Branch");
    expect(page.headings).toEqual(["Inputs", "Outputs"]);
    expect(page.tables.map((table) => table.heading)).toEqual(["Inputs", "Outputs"]);
  });

  it("reads frontmatter values unquoted", () => {
    expect(frontmatter('---\nnode: "math.add"\ncomponent: A, B\n---\n# X')).toEqual({ node: "math.add", component: "A, B" });
    expect(frontmatter("# No frontmatter")).toEqual({});
  });

  it("turns inline Markdown into plain text", () => {
    expect(markdownToPlainText("A **bold** _soft_ `code` [link](x.md) <kbd>Alt</kbd> \\* &lt;b&gt;")).toBe("A bold soft code link Alt * <b>");
    expect(markdownToPlainText("snake_case_name stays")).toBe("snake_case_name stays");
  });

  it("slugs headings as GitHub does and maps files to site paths", () => {
    expect(githubHeadingSlug("Physics & Collision (3D)")).toBe("physics--collision-3d");
    expect(docsSitePath("scripting/class/branch.md")).toBe("/scripting/class/branch");
    expect(docsSitePath("scripting/index.md")).toBe("/scripting/");
    expect(docsSitePath("index.md")).toBe("/");
    expect(docsPinKey("out", "Value")).toBe("out:Value");
    expect(docsNodeKey("script", "flow.branch")).toBe("class/flow.branch");
    expect(docsNodeKey("script", "anim.pose.blend")).toBe("animation/anim.pose.blend");
    expect(docsNodeKey("behaviour-tree", "bt.task.wait")).toBe("behaviour-tree/bt.task.wait");
  });
});

describe("readDocsIndex", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function write(file: string, text: string) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }

  it("indexes node pages by graph folder and node id, and every other page by site path", () => {
    root = mkdtempSync(path.join(tmpdir(), "docs-index-"));
    write("scripting/class/branch.md", NODE_PAGE);
    write("scripting/material/acos.md", "---\nnode: math.acos\n---\n\n# Acos\n\nArc cosine.\n");
    write("scripting/class/index.md", "# Class Nodes\n\nAll of them.\n");
    write(
      "components/water.md",
      "---\ncomponent: WaterOceanComponent, WaterLakeComponent\n---\n\n# Water\n\nWater.\n\n## Surface\n\n| Setting | Meaning |\n| --- | --- |\n| Width, Height | Size. |\n| Colour | Tint. |\n\n## Colour\n\nA heading wins.\n\n## Surface\n\nAgain.\n",
    );
    write("assets/texture.md", "---\nasset: Texture\n---\n\n# Textures\n\nPictures.\n");
    write(".vitepress/ignored.md", "---\nnode: nope\n---\n# Ignored\n");

    const index = readDocsIndex(root);
    expect(Object.keys(index.nodes).sort()).toEqual(["class/flow.branch", "material/math.acos"]);
    expect(index.nodes["material/math.acos"]).toEqual({ path: "/scripting/material/acos", summary: "Arc cosine.", pins: {}, sections: [] });
    expect(index.nodes["class/flow.branch"]!.path).toBe("/scripting/class/branch");
    expect(index.components).toEqual({ WaterOceanComponent: "/components/water", WaterLakeComponent: "/components/water" });
    expect(index.assets).toEqual({ Texture: "/assets/texture" });
    expect(index.pages["/scripting/class/"]).toEqual({ title: "Class Nodes", anchors: {} });
    expect(index.pages["/components/water"]).toEqual({
      title: "Water",
      anchors: { width: "surface", height: "surface", colour: "colour", surface: "surface" },
    });
  });

  it("serves the index as a module", async () => {
    root = mkdtempSync(path.join(tmpdir(), "docs-index-"));
    write("assets/texture.md", "---\nasset: Texture\n---\n\n# Textures\n\nPictures.\n");
    const source = docsIndexModuleSource(root);
    const module = (await import(`data:text/javascript,${encodeURIComponent(source)}`)) as { default: unknown };
    expect(module.default).toEqual(readDocsIndex(root));
  });
});
