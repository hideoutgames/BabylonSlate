import { describe, expect, it } from "vitest";
import { documentMayUseDefaultFont, documentTextFonts, graphMayAddTextComponents } from "./text-fonts";
import { UI_CONTROL_2D_CLASS_IDS } from "./ui-controls2d";

const text2d = (properties: Record<string, unknown>) => ({ id: "t", classId: "2DTextComponent", properties: { text: "Hi", ...properties } });

describe("documentTextFonts", () => {
  it("lists each text's Font and mode anywhere in a document, with null for a 2D Text without a Font", () => {
    const document = {
      actors: [{ components: [text2d({ fontAssetGuid: "body" }), text2d({ fontAssetGuid: "", renderer: "msdf" })] }],
      nested: { components: [{ classId: "2DRichTextComponent", properties: { text: "x", fontAssetGuid: "rich" } }] },
      label: { classId: "Text3DComponent", properties: { fontAssetGuid: "glyphs" } },
      // 3D Text without a Font draws the bundled face, never the Default Font.
      bare: { classId: "Text3DComponent", properties: { fontAssetGuid: "" } },
    };
    expect(documentTextFonts(document)).toEqual([["body", "bitmap"], [null, "msdf"], ["rich", "bitmap"], ["glyphs", "facetype"]]);
  });

  it("counts the labels of UI controls as Bitmap texts without a Font, and no control that draws none", () => {
    const controls = (...classIds: string[]) => ({ actors: [{ components: classIds.map((classId) => ({ id: classId, classId, properties: {} })) }] });
    const labelled = ["2DTextInputComponent", "2DNumericInputComponent", "2DDropdownComponent"];
    for (const classId of labelled) {
      expect(documentTextFonts(controls(classId))).toEqual([[null, "bitmap"]]);
      expect(documentMayUseDefaultFont(controls(classId))).toBe(true);
    }
    expect(documentMayUseDefaultFont(controls(...UI_CONTROL_2D_CLASS_IDS.filter((classId) => !labelled.includes(classId)), "2DButtonComponent"))).toBe(false);
  });
});

describe("graphMayAddTextComponents", () => {
  const add = (data: Record<string, unknown>, id = "add") => ({ id, type: "component.add", position: { x: 0, y: 0 }, data });

  it.each([
    ["a 2D Text literal", { nodes: [add({ "default:classId": "2DTextComponent" })], edges: [] }, true],
    ["a 2D Rich Text literal in a function graph", { nodes: [], edges: [], functionGraphs: { f: { nodes: [add({ "default:classId": "2DRichTextComponent" })], edges: [] } } }, true],
    ["a UI control with a label", { nodes: [add({ "default:classId": "2DDropdownComponent" })], edges: [] }, true],
    ["a wired Class", { nodes: [add({ "default:classId": "MeshComponent" })], edges: [{ source: "pick", target: "add", targetHandle: "classId" }] }, true],
    ["a component Class of its own, which may derive from a text one", { nodes: [add({ "default:classId": "BadgeLabel" })], edges: [] }, true],
    ["an engine component that is not text", { nodes: [add({ "default:classId": "MeshComponent" })], edges: [] }, false],
    ["no Class", { nodes: [add({})], edges: [] }, false],
    ["no Add Component", { nodes: [{ id: "x", type: "component.has", data: { "default:classId": "2DTextComponent" } }], edges: [] }, false],
  ])("%s → %s", (_name, graph, expected) => {
    expect(graphMayAddTextComponents(graph)).toBe(expected);
  });
});

describe("documentMayUseDefaultFont", () => {
  it("is true for a 2D Text without a Font and false when every text names its Font", () => {
    expect(documentMayUseDefaultFont({ actors: [{ components: [text2d({ fontAssetGuid: null })] }] })).toBe(true);
    expect(documentMayUseDefaultFont({ actors: [{ components: [text2d({ fontAssetGuid: "body" })] }] })).toBe(false);
    expect(documentMayUseDefaultFont(null)).toBe(false);
  });
});
