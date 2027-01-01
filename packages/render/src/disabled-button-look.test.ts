import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { createActor, createDefaultScene, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { EditorSceneSync } from "./editor-scene-sync";

const disposers: Array<() => void> = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

const button = (id: string, enabled = true, parentId: string | null = null): SerializedComponent => ({ id, classId: "2DButtonComponent", parentId, properties: { enabled, normalMaterialGuid: "normal", disabledMaterialGuid: "gray" } });
const check = (id: string, parentId: string | null = null): SerializedComponent => ({ id, classId: "2DCheckboxComponent", parentId, properties: { disabledMaterialGuid: "gray" } });
const actor = (id: string, parentId: string | null, ...components: SerializedComponent[]): SerializedActor => createActor(id, id, { classId: "SceneLayerActor", parentId: parentId ?? undefined, components });

/** A viewport, and which of `ids` it draws gray as its document has `actors`. */
function viewport() {
  const engine = new NullEngine({ renderWidth: 256, renderHeight: 256, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 }), scene = new Scene(engine);
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const materials = new Map(["normal", "gray"].map((name) => [name, Object.assign(new StandardMaterial(name, scene), { metadata: { materialDomain: "ui" } })]));
  const sync = new EditorSceneSync(scene, undefined, { resolveMaterial: (guid) => materials.get(guid) ?? null });
  return (actors: SerializedActor[], ids: readonly string[]) => {
    sync.apply({ ...createDefaultScene(), actors });
    return ids.filter((id) => {
      // One that is alone on its actor is the actor's own mesh.
      const owner = actors.find((entry) => entry.components.some((component) => component.id === id))!;
      const mesh = scene.getMeshByName(`editorActor:${owner.id}|${id}`) ?? scene.getMeshByName(`editorActor:${owner.id}`);
      return mesh!.material === materials.get("gray");
    });
  };
}

it("shows what a 2D Button holds as off in a viewport while the button is off: on its actor, and on child actors three levels deep", () => {
  const gray = viewport(), ids = ["outer", "inner", "row-button", "deep-check", "beside"];
  const menu = (enabled: boolean) => [actor("menu", null, button("outer", enabled), button("inner", true, "outer")), actor("row", "menu", button("row-button")),
    actor("deep", "row", check("deep-check")), actor("other", null, button("beside"))];
  expect(gray(menu(true), ids)).toEqual([]);
  expect(gray(menu(false), ids)).toEqual(["outer", "inner", "row-button", "deep-check"]);
  // The row leaves the button, and comes back.
  expect(gray(menu(false).map((entry) => entry.id === "row" ? { ...entry, parentId: null } : entry), ids)).toEqual(["outer", "inner"]);
  expect(gray(menu(false), ids)).toEqual(["outer", "inner", "row-button", "deep-check"]);
  expect(gray(menu(true), ids)).toEqual([]);
});

it("shows the same in a Class viewport, where an actor stands in for each component", () => {
  const gray = viewport(), ids = ["outer", "inner", "check", "beside"];
  const standIn = ({ parentId, ...component }: SerializedComponent) => actor(component.id, parentId ?? null, component);
  const menu = (enabled: boolean) => [button("outer", enabled), { id: "box", classId: "2DVerticalBoxComponent", parentId: "outer", properties: {} }, button("inner", true, "box"), check("check", "inner"), check("beside")].map(standIn);
  expect(gray(menu(true), ids)).toEqual([]);
  expect(gray(menu(false), ids)).toEqual(["outer", "inner", "check"]);
  expect(gray(menu(true), ids)).toEqual([]);
});
