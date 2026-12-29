import { describe, expect, it } from "vitest";
import { collectAssetDependencyMetadata } from "@haptic/assets";
import { createActor, ENGINE_COMPONENT_CLASS_IDS } from "@haptic/core";
import { engineScriptApiFor } from "@haptic/object-model";
import { defaultComponentAuthoringProperties } from "./component-authoring";

describe("defaultComponentAuthoringProperties", () => {
  // A script variable whose property the component never authors reads nothing and sets nothing it uses.
  it.each(["AreaRectLightComponent", "MirrorComponent", "PortalComponent", "ReflectionProbeComponent"])(
    "authors every property %s's script variables name",
    (classId) => {
      const authored = Object.keys(defaultComponentAuthoringProperties(classId));
      const variables = engineScriptApiFor(classId)?.variables ?? [];
      expect(variables.length).toBeGreaterThan(0);
      expect(variables.filter((variable) => !authored.includes(variable.propertyKey)).map((variable) => variable.name)).toEqual([]);
    },
  );

  it("names no asset the dependency metadata does not know, and no part of a 2D control that no control has", () => {
    const fields = ENGINE_COMPONENT_CLASS_IDS.flatMap((classId) => {
      const authored = (["2d", "3d"] as const).flatMap((world) => Object.keys(defaultComponentAuthoringProperties(classId, world, world)));
      const scripted = (engineScriptApiFor(classId)?.variables ?? []).map((variable) => variable.propertyKey);
      return [...new Set([...authored, ...scripted])].filter((key) => key.endsWith("Guid")).map((key) => ({ classId, key }));
    });
    const listed = ({ classId, key }: { classId: string; key: string }) => collectAssetDependencyMetadata("Scene",
      { actors: [createActor("a", "A", { components: [{ id: "c", classId, properties: { [key]: "named" } }] })] }).dependencies.includes("named");
    expect(fields.length).toBeGreaterThan(100);
    expect(fields.filter((field) => !listed(field))).toEqual([]);
    expect(fields.filter(({ key }) => /^(handle|selection|check|arrow|button|popup|item)(Material|Texture)Guid$/.test(key))).toEqual([]);
  });
});
