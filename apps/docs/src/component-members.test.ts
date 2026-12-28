import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createMarkdownRenderer } from "vitepress";
import { describe, expect, it } from "vitest";
import {
  COMPONENT_MEMBERS_PAGE,
  componentMembersPage,
  componentPagesByClass,
  installComponentMemberLines,
  readObjectClasses,
} from "./component-members";
import { docsRoot } from "./sidebar";

const classes = readObjectClasses();
const pages = componentPagesByClass(docsRoot);

describe("the Component Members page", () => {
  // Generated from the editor's manifest; rerun with HAPTIC_UPDATE_NODE_API_MANIFEST=1 after changing it.
  it("lists exactly the manifest's members", () => {
    const page = componentMembersPage(classes, pages);
    const file = path.join(docsRoot, COMPONENT_MEMBERS_PAGE);
    if (process.env.HAPTIC_UPDATE_NODE_API_MANIFEST === "1") writeFileSync(file, page);
    expect(readFileSync(file, "utf8")).toBe(page);
  });

  it("names every component as its own page does, with each member beside its name in graphs", () => {
    expect(classes.filter((entry) => entry.component && !pages.has(entry.classId))).toEqual([]);
    const page = componentMembersPage([
      { classId: "2DSliderComponent", name: "Slider2DComponent", component: true, members: [
        { title: "Value", name: "value", type: "Float" }, { title: "Focused", name: "focused", type: "Bool", readOnly: true },
        { title: "Set Value", name: "setValue", type: "Bool", params: [{ name: "value", type: "Float" }] },
        { title: "Slide", name: "slide", type: "void", params: [{ name: "seconds", type: "Float", optional: true }], async: true },
      ] },
      { classId: "SaveGameComponent", name: "SaveGameComponent", component: true, members: [] },
      { classId: "RichText2DLetter", name: "RichText2DLetter", members: [{ title: "Index", name: "index", type: "Int", readOnly: true }] },
    ], pages);
    expect(page.split("\n## ").slice(1)).toEqual([
      "2D Slider\n\nClass: `Slider2DComponent`. See [2D Slider](../components/2d-slider.md).\n\n| In graphs | In code | Type |\n| --- | --- | --- |\n| Value | `value` | `Float` |\n| Focused | `focused` | `Bool`, read-only |\n| Set Value | `setValue(value: Float)` | `Bool` |\n| Slide | `slide(seconds?: Float)` | `Promise<void>` |\n",
      "Save Game\n\nClass: `SaveGameComponent`. See [Save Game](../components/save-game.md).\n\nIt has no members of its own, only those of every component.\n",
      "Rich Text 2D Letter\n\nType: `RichText2DLetter`.\n\n| In graphs | In code | Type |\n| --- | --- | --- |\n| Index | `index` | `Int`, read-only |\n",
    ]);
  });
});

describe("component pages", () => {
  it("name their class in Code under the summary, linked to its section", async () => {
    const md = await createMarkdownRenderer(docsRoot, {}, "/");
    installComponentMemberLines(md as unknown as Parameters<typeof installComponentMemberLines>[0], classes, pages);
    const html = md.render(readFileSync(path.join(docsRoot, "components/2d-slider.md"), "utf8"), { relativePath: "components/2d-slider.md" });
    const [, href] = /<p class="haptic-engine-function"><strong>In code<\/strong>: <a href="([^"]+)"><code>Slider2DComponent<\/code><\/a><\/p>/.exec(html)!;
    // The fragment is the one VitePress gives the section's heading.
    const members = md.render(readFileSync(path.join(docsRoot, COMPONENT_MEMBERS_PAGE), "utf8"), { relativePath: COMPONENT_MEMBERS_PAGE });
    expect(href!.split("#")[0]).toBe("../scripting/component-members");
    expect(members).toContain(`id="${href!.split("#")[1]}"`);
    expect(md.render("# Code", { relativePath: "scripting/code.md" })).not.toContain("haptic-engine-function");
  });
});
