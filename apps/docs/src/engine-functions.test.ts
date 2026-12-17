import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createMarkdownRenderer } from "vitepress";
import { describe, expect, it } from "vitest";
import {
  ENGINE_FUNCTIONS_PAGE,
  engineFunctionsPage,
  installEngineFunctionLines,
  nodePagesById,
  readEngineFunctions,
} from "./engine-functions";
import { docsRoot } from "./sidebar";

describe("the Engine Functions page", () => {
  const manifest = readEngineFunctions();

  // Generated from the node API manifest; rerun with HAPTIC_UPDATE_NODE_API_MANIFEST=1 after changing it.
  it("lists exactly the manifest's functions", () => {
    const page = engineFunctionsPage(manifest, nodePagesById(docsRoot));
    const file = path.join(docsRoot, ENGINE_FUNCTIONS_PAGE);
    if (process.env.HAPTIC_UPDATE_NODE_API_MANIFEST === "1") writeFileSync(file, page);
    expect(readFileSync(file, "utf8")).toBe(page);
  });

  it("names only the Code-extendable bases that have a function on this, and nothing where none does", () => {
    const page = engineFunctionsPage(manifest, nodePagesById(docsRoot));
    const row = (name: string) => page.split("\n").find((line) => line.startsWith(`| [\`${name}\``))!;
    // A Light Component's function: no Code class is one.
    expect(row("setLightIntensity")).toBeDefined();
    expect(row("setLightIntensity")).not.toContain("in Code classes of");
    expect(row("getActorLocation")).toContain("Also `this.getActorLocation()` in Code classes of Actor, RenderTargetCapture, SceneLayerActor, SceneLayerActorSwitcher, SceneStreamingActor and the [default actors](../scenes/actors.md#default-actors).");
  });

  it("links a hand-written function to the nodes it does the work of, and calls only one no node has code only", () => {
    const page = engineFunctionsPage({
      functions: [
        { id: "handwritten:Engine.SaveGame.getSaveField", call: "Engine.SaveGame.getSaveField", params: [{ name: "field", type: "String", optional: false }], returns: "T", async: false,
          description: "Reads a field.", handWritten: true, graphNodes: ["saveGame.getField"] },
        { id: "handwritten:Engine.Input.bindTouch", call: "Engine.Input.bindTouch", params: [], returns: "() => void", async: false,
          description: "Binds touch.", handWritten: true, graphNodes: ["input.onTouchBegan", "input.onTouchEnded"] },
        { id: "handwritten:Engine.Input.isKeyDown", call: "Engine.Input.isKeyDown", params: [], returns: "Bool", async: false, description: "Reads a key.", handWritten: true },
      ],
      excluded: [],
    }, new Map([
      ["saveGame.getField", { path: "class/get-save-field.md", title: "Get Save Field", summary: "" }],
      ["input.onTouchBegan", { path: "class/event-on-touch-began.md", title: "Event On Touch Began", summary: "" }],
      ["input.onTouchEnded", { path: "class/event-on-touch-ended.md", title: "Event On Touch Ended", summary: "" }],
    ]));
    expect(page.split("\n").filter((line) => line.startsWith("| `"))).toEqual([
      "| `bindTouch()` | `() => void` | Binds touch. In graphs: [Event On Touch Began](class/event-on-touch-began.md) and [Event On Touch Ended](class/event-on-touch-ended.md). |",
      "| `isKeyDown()` | `Bool` | Reads a key. Code only: no node. |",
      "| `getSaveField(field: String)` | `T` | Reads a field. In graphs: [Get Save Field](class/get-save-field.md). |",
    ]);
    // In the real manifest, every node a hand-written function names has a page.
    const pages = nodePagesById(docsRoot);
    expect(manifest.functions.flatMap((fn) => fn.graphNodes ?? []).filter((id) => !pages.has(id))).toEqual([]);
    const real = engineFunctionsPage(manifest, nodePagesById(docsRoot));
    expect(real).toContain("| `getSaveField(field: String)` | `T` | The value of the default Save Game's field with this name, as its Get Save node reads it. In graphs: [Get Save Field](class/get-save-field.md). |");
    expect(real).toContain("| `get(classValue: Class)` | `Object` | The Game or Scene Subsystem of a class, as Get &lt;Subsystem> gives it, or null. In graphs: [Get Subsystem](class/get-subsystem.md). |");
  });

  it("writes a row per function under its namespace, linked to its node's page", () => {
    const page = engineFunctionsPage({
      functions: [
        { id: "actor.destroy", call: "Engine.Actor.destroyActor", params: [{ name: "target", type: "Actor", optional: true }], returns: "void", async: false, description: "" },
        { id: "math.add", call: "Engine.Math.add", params: [{ name: "a", type: "Float | Vector", optional: false }], returns: "Float | Vector", async: false, description: "Add" },
        { id: "timers.delay", call: "Engine.Timers.delay", params: [{ name: "duration", type: "Float", optional: false }], returns: "void", async: true, description: "Waits." },
        { id: "transform.setLocation", call: "Engine.Transform.setActorLocation", params: [
          { name: "target", type: "Actor", optional: false, undefinedForDefault: true }, { name: "location", type: "Vector3", optional: false },
        ], returns: "void", async: false, description: "Moves it." },
      ],
      excluded: [],
    }, new Map([["actor.destroy", { path: "class/destroy-actor.md", title: "Destroy Actor", summary: "Removes an actor." }]]));
    expect(page.split("\n## ").slice(1)).toEqual([
      "Actor\n\n| Function | Returns | Description |\n| --- | --- | --- |\n| [`destroyActor`](class/destroy-actor.md)`(target?: Actor)` | `void` | Removes an actor. |\n",
      "Math\n\n| Function | Returns | Description |\n| --- | --- | --- |\n| `add(a: Float \\| Vector)` | `Float \\| Vector` | Add |\n",
      "Timers\n\n| Function | Returns | Description |\n| --- | --- | --- |\n| `delay(duration: Float)` | `Promise<void>` | Waits. Waits: use `await`. |\n",
      // A defaulted parameter a required one follows cannot be left out: undefined gives its default.
      "Transform\n\n| Function | Returns | Description |\n| --- | --- | --- |\n| `setActorLocation(target: Actor \\| undefined, location: Vector3)` | `void` | Moves it. |\n",
    ]);
  });
});

describe("node pages", () => {
  it("show the engine function of their node under the summary", async () => {
    const md = await createMarkdownRenderer(docsRoot, {}, "/");
    installEngineFunctionLines(md as unknown as Parameters<typeof installEngineFunctionLines>[0], readEngineFunctions());
    const source = readFileSync(path.join(docsRoot, "scripting/class/destroy-actor.md"), "utf8");
    const html = md.render(source, { relativePath: "scripting/class/destroy-actor.md" });
    expect(html).toContain('<p class="haptic-engine-function"><strong>In code</strong>: <a href="../engine-functions#actor"><code>Engine.Actor.destroyActor(target?: Actor)</code></a></p>');
    // A node with no function (Branch is flow control) gets no line.
    const branch = readFileSync(path.join(docsRoot, "scripting/class/branch.md"), "utf8");
    expect(md.render(branch, { relativePath: "scripting/class/branch.md" })).not.toContain("haptic-engine-function");
  });
});
