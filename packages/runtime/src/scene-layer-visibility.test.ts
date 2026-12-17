import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedActor } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";
import { createObjectMembers } from "./script-object-members";
import type { ScriptHostServices } from "./script-host-services";

/** A layer: a Vertical Box holding three 100-pixel-high Materials; a panel parent with a button child; a button beside it. */
function layer(states: { middle?: string; parent?: string } = {}) {
  const document = createDefaultSceneLayer();
  const visual = (id: string, parentId: string, extra: Partial<SerializedActor> = {}) =>
    ({ ...createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: `${id}-visual`, classId: "2DMaterialComponent", properties: {} }] }), ...extra });
  document.actors = [
    createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { width: 400, heightMode: "content" } }] }),
    visual("a", "column"),
    visual("b", "column", states.middle ? { visibility: states.middle as SerializedActor["visibility"] } : {}),
    visual("c", "column"),
    { ...createActor("parent", "Parent", { classId: "SceneLayerActor", transform: { position: [500, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] },
      components: [{ id: "parent-panel", classId: "2DPanelComponent", properties: {} }, { id: "parent-hit", classId: "2DButtonComponent", properties: {} }] }),
    ...(states.parent ? { visibility: states.parent as SerializedActor["visibility"] } : {}) },
    createActor("child", "Child", { classId: "SceneLayerActor", parentId: "parent",
      components: [{ id: "child-panel", classId: "2DPanelComponent", properties: { layoutContainer: { paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 20 } } },
        { id: "child-hit", classId: "2DButtonComponent", properties: {} }] }),
  ];
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: document }, onCommand: (command) => commands.push(command) });
  runtime.realizePlayWorld();
  const live = runtime.createSceneLayer("hud")!;
  runtime.start(); runtime.tick();
  const actor = (id: string) => runtime.getWorld().findActor(`${live.guid}:${id}`)!;
  const entry = (id: string, componentId: string) => commands.flatMap((command) => command.type === "sceneLayerLayout" ? command.entries : [])
    .filter((item) => item.actorId === `${live.guid}:${id}` && item.componentId === componentId).at(-1)!;
  /** The Hit Test the actor's visuals were last sent with. */
  const hitTest = (id: string) => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> =>
    command.type === "assignMesh" && command.actorGuid === `${live.guid}:${id}`).at(-1)?.hitTest;
  return { runtime, actor, entry, hitTest };
}

describe("Scene Layer Visibility in Play", () => {
  it("lets Hidden keep its cell and Collapsed free it, and draws neither", () => {
    // The 300-high column puts c at -100; Collapsed b leaves it 200 high, c at -50.
    for (const [middle, cY] of [[undefined, -100], ["hidden", -100], ["collapsed", -50]] as const) {
      const { runtime, actor, entry } = layer({ middle });
      try {
        expect(entry("c", "c-visual").rect.y).toBeCloseTo(cY, 6);
        expect(actor("b").getVariable("visible")).toBe(middle === undefined);
      } finally { runtime.stop(); }
    }
  });

  it("hides what a Hidden or Collapsed actor holds, and shows it again when it is Visible", () => {
    const { runtime, actor } = layer({ parent: "hidden" });
    try {
      expect([actor("parent").getVariable("visible"), actor("child").getVariable("visible")]).toEqual([false, false]);
      actor("parent").setVariable("visibility", undefined);
      runtime.tick();
      expect([actor("parent").getVariable("visible"), actor("child").getVariable("visible")]).toEqual([true, true]);
    } finally { runtime.stop(); }
  });

  it("lets a Not Hit-Testable actor's picks fall through as Ignore: with its children, or its own visuals only", () => {
    const shown = layer();
    try { expect([shown.hitTest("parent"), shown.hitTest("child")]).toEqual(["block", "block"]); } finally { shown.runtime.stop(); }
    const all = layer({ parent: "hitTestInvisible" });
    try { expect([all.hitTest("parent"), all.hitTest("child")]).toEqual(["ignore", "ignore"]); } finally { all.runtime.stop(); }
    const self = layer({ parent: "selfHitTestInvisible" });
    try {
      expect([self.hitTest("parent"), self.hitTest("child")]).toEqual(["ignore", "block"]);
      // A script making it Visible again sends its visuals with their Hit Test.
      self.actor("parent").setVariable("visibility", undefined);
      self.runtime.tick();
      expect(self.hitTest("parent")).toBe("block");
    } finally { self.runtime.stop(); }
  });

  it("keeps focus navigation off Not Hit-Testable buttons and what a Self And All Children one holds", () => {
    const focusable = (parent?: string) => {
      const { runtime } = layer({ parent });
      try {
        const focused = () => runtime.getWorld().getActors().flatMap((owner) => owner.components).filter((component) => component.getVariable("focused") === true)
          .map((component) => component.sourceId ?? component.guid);
        const seen = new Set<string>();
        for (let step = 0; step < 4; step++) { runtime.applySceneLayerFocusNavigate(false); focused().forEach((id) => seen.add(id)); }
        return [...seen].sort();
      } finally { runtime.stop(); }
    };
    expect(focusable()).toEqual(["child-hit", "parent-hit"]);
    expect(focusable("selfHitTestInvisible")).toEqual(["child-hit"]);
    expect(focusable("hitTestInvisible")).toEqual([]);
  });

  it("reads and writes Visibility through the script nodes, the Boolean ones as Visible and Collapsed", () => {
    const { runtime, actor } = layer({ middle: "hidden" });
    try {
      const warnings: string[] = [];
      const members = createObjectMembers({
        refreshComponent: () => {},
        log: (level: string, _category: string, message: string) => { if (level === "warning") warnings.push(message); },
      } as unknown as ScriptHostServices);
      const b = actor("b"), visual = b.components[0]!;
      expect(members.getElementVisibility(b)).toBe("hidden");
      expect(members.isActorHidden(b)).toBe(true);
      members.setElementVisibility(b, "selfHitTestInvisible");
      expect(members.getElementVisibility(b)).toBe("selfHitTestInvisible");
      expect(members.isActorHidden(b)).toBe(false);
      members.setElementVisibility(b, "sideways");
      members.setElementVisibility(visual, "sideways");
      expect(members.getElementVisibility(b)).toBe("selfHitTestInvisible");
      // An unknown name changes nothing and is reported once, naming the names it takes.
      expect(warnings).toEqual([
        "Set Element Visibility does not know \"sideways\", so it changes nothing. Use visible, collapsed, hidden, hitTestInvisible or selfHitTestInvisible.",
      ]);
      members.setActorHidden(b, true);
      expect(b.getVariable("visibility")).toBe("collapsed");
      members.setActorHidden(b, false);
      expect(b.getVariable("visibility")).toBeUndefined();
      members.setComponentVisible(visual, false, false);
      expect([visual.getVariable("visibility"), members.isComponentVisible(visual)]).toEqual(["collapsed", false]);
      members.setElementVisibility(visual, "hitTestInvisible");
      expect(members.isComponentVisible(visual)).toBe(true);
      runtime.tick();
      expect(visual.getVariable("visible")).toBe(true);
    } finally { runtime.stop(); }
  });
});
