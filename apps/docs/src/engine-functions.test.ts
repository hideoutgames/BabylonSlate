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
    }, new Map([["actor.destroy", { path: "class/destroy-actor.md", summary: "Removes an actor." }]]));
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
