import { describe, expect, it } from "vitest";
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
});
