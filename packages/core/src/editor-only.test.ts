import { describe, expect, it } from "vitest";
import {
  classHeaderMeta,
  isEditorFunctionLibraryClass,
  isEditorGraphClass,
  isEditorGraphHost,
  isEditorOnlyAsset,
  isEditorOnlyAssetType,
  isEditorUtilityObjectClass,
  isFunctionLibraryClass,
} from "./editor-only";

describe("editor-only assets", () => {
  const parentOf = (id: string) => {
    if (id === "LevelTools") return "EditorUtilityObject";
    if (id === "EditorUtilityObject") return "Object";
    if (id === "Hero") return "Actor";
    if (id === "MathLib") return "FunctionLibrary";
    if (id === "FunctionLibrary") return "Object";
    if (id === "EditorMath") return "EditorFunctionLibrary";
    if (id === "EditorFunctionLibrary") return "FunctionLibrary";
    return null;
  };

  it("strips leftover EditorUtilityInterface files from Play and export", () => {
    expect(isEditorOnlyAssetType("EditorUtilityInterface")).toBe(true);
    expect(isEditorOnlyAssetType("PluginSettings")).toBe(true);
    expect(isEditorOnlyAssetType("SkyboxCreator")).toBe(true);
    expect(isEditorOnlyAssetType("Class")).toBe(false);
    expect(isEditorOnlyAssetType("Texture")).toBe(false);
    expect(
      isEditorOnlyAsset(
        { type: "EditorUtilityInterface", parentClass: null },
        parentOf,
      ),
    ).toBe(true);
  });

  it("walks the EditorUtilityObject parent chain on Class assets", () => {
    expect(isEditorUtilityObjectClass("LevelTools", parentOf)).toBe(true);
    expect(isEditorUtilityObjectClass("Hero", parentOf)).toBe(false);
    expect(
      isEditorOnlyAsset(
        { type: "Class", parentClass: "LevelTools" },
        parentOf,
      ),
    ).toBe(true);
    expect(
      isEditorOnlyAsset({ type: "Class", parentClass: "Actor" }, parentOf),
    ).toBe(false);
  });

  it("does not treat FunctionLibrary ancestry as editor-only", () => {
    expect(isEditorFunctionLibraryClass("MathLib", parentOf)).toBe(false);
    expect(
      isEditorOnlyAsset({ type: "Class", parentClass: "MathLib" }, parentOf),
    ).toBe(false);
  });

  it("treats EditorFunctionLibrary ancestry as editor-only on Class assets", () => {
    expect(isEditorFunctionLibraryClass("EditorMath", parentOf)).toBe(true);
    expect(
      isEditorOnlyAsset({ type: "Class", parentClass: "EditorMath" }, parentOf),
    ).toBe(true);
  });

  it("detects editor graph hosts from parent class and editorGraph", () => {
    expect(isEditorGraphHost({ assetType: "Class" })).toBe(false);
    expect(isEditorGraphHost({ assetType: "EditorUtilityInterface" })).toBe(
      false,
    );
    expect(
      isEditorGraphHost({ parentClass: "EditorUtilityObject", parentOf }),
    ).toBe(true);
    expect(isEditorGraphHost({ editorGraph: true })).toBe(true);
    expect(isEditorGraphClass("LevelTools", parentOf)).toBe(true);
    expect(isEditorGraphClass("EditorMath", parentOf)).toBe(true);
    expect(isEditorGraphClass("Hero", parentOf)).toBe(false);
  });

  it("treats EditorFunctionLibrary as a FunctionLibrary", () => {
    expect(isFunctionLibraryClass("EditorFunctionLibrary", parentOf)).toBe(
      true,
    );
    expect(isFunctionLibraryClass("MathLib", parentOf)).toBe(true);
    expect(isFunctionLibraryClass("Hero", parentOf)).toBe(false);
  });

  it("indexes class variables, functions, and events with typeClassId for closed assets", () => {
    expect(
      classHeaderMeta({
        members: [
          {
            id: "var-1",
            kind: "variable",
            name: "Target",
            typeId: "object",
            typeClassId: "Hero",
          },
          {
            id: "var-local",
            kind: "variable",
            name: "Temp",
            typeId: "float",
            functionId: "fn-1",
          },
          {
            id: "fn-1",
            kind: "function",
            name: "Possess",
            overridable: true,
            pins: [
              {
                name: "pawn",
                typeId: "object",
                direction: "in",
                typeClassId: "Pawn",
              },
            ],
          },
          {
            id: "ev-1",
            kind: "event",
            name: "On Hit",
            pins: [
              {
                name: "other",
                typeId: "object",
                direction: "out",
                typeClassId: "Actor",
              },
            ],
          },
          { id: "if-1", kind: "interface", name: "Damageable", assetGuid: "g1" },
        ],
      }),
    ).toEqual({
      functions: [
        {
          id: "fn-1",
          name: "Possess",
          overridable: true,
          pins: [
            {
              name: "pawn",
              typeId: "object",
              direction: "in",
              typeClassId: "Pawn",
            },
          ],
        },
      ],
      variables: [
        {
          id: "var-1",
          name: "Target",
          typeId: "object",
          typeClassId: "Hero",
        },
      ],
      events: [
        {
          id: "ev-1",
          name: "On Hit",
          pins: [
            {
              name: "other",
              typeId: "object",
              direction: "out",
              typeClassId: "Actor",
            },
          ],
        },
      ],
      interfaces: [
        { id: "if-1", name: "Damageable", assetGuid: "g1" },
      ],
      components: [],
    });
  });

  it("indexes Array and Map container fields on Class header variables", () => {
    expect(
      classHeaderMeta({
        members: [
          {
            id: "var-scores",
            kind: "variable",
            name: "Scores",
            typeId: "float",
            container: "array",
          },
          {
            id: "var-names",
            kind: "variable",
            name: "Names",
            typeId: "string",
            container: "map",
            keyTypeId: "int",
          },
          {
            id: "var-single",
            kind: "variable",
            name: "Health",
            typeId: "float",
            container: "single",
          },
        ],
      }).variables,
    ).toEqual([
      {
        id: "var-scores",
        name: "Scores",
        typeId: "float",
        container: "array",
      },
      {
        id: "var-names",
        name: "Names",
        typeId: "string",
        container: "map",
        keyTypeId: "int",
      },
      {
        id: "var-single",
        name: "Health",
        typeId: "float",
      },
    ]);
  });

  it("indexes a Soft Loading policy on Class header variables so closed assets keep the role", () => {
    expect(
      classHeaderMeta({
        members: [
          { id: "weapon", kind: "variable", name: "Weapon", typeId: "asset", typeClassId: "Model" },
          { id: "cue", kind: "variable", name: "Cue", typeId: "asset", typeClassId: "Audio", loading: "soft" },
        ],
      }).variables,
    ).toEqual([
      { id: "weapon", name: "Weapon", typeId: "asset", typeClassId: "Model" },
      { id: "cue", name: "Cue", typeId: "asset", typeClassId: "Audio", loading: "soft" },
    ]);
  });

  it("indexes prefab components on Class headers", () => {
    const materialInstance = {
      materialGuid: "material-1",
      parameters: { Tint: { kind: "color" as const, value: [1, 0.5, 0, 1] as [number, number, number, number] } },
    };
    expect(
      classHeaderMeta({
        members: [],
        components: [
          {
            id: "mesh-1",
            classId: "MeshComponent",
            parentId: null,
            properties: { meshKind: "box" },
          },
          {
            id: "trigger-1",
            classId: "ColliderComponent",
            name: " Launch Trigger ",
            parentId: "mesh-1",
            properties: {},
            variables: { "member-force": 12 },
            materialInstance,
          },
          // A subclass's override of an inherited row keeps the fields it owns, so a closed subclass layers correctly.
          { id: "inherited-1", classId: "MeshComponent", parentId: null, properties: { meshKind: "sphere" }, overrideKeys: ["meshKind"] },
        ],
      }),
    ).toEqual({
      functions: [],
      variables: [],
      events: [],
      interfaces: [],
      components: [
        {
          id: "mesh-1",
          classId: "MeshComponent",
          parentId: null,
          properties: { meshKind: "box" },
        },
        {
          id: "trigger-1",
          classId: "ColliderComponent",
          name: "Launch Trigger",
          parentId: "mesh-1",
          properties: {},
          variables: { "member-force": 12 },
          materialInstance,
        },
        { id: "inherited-1", classId: "MeshComponent", parentId: null, properties: { meshKind: "sphere" }, overrideKeys: ["meshKind"] },
      ],
      // The Class stores a component list, so a closed copy of it with none left is an empty template.
      componentsAuthored: true,
    });
  });
});
