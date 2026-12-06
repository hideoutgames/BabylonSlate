import type { EngineClassScriptApi, EngineScriptPin } from "./engine-script-api";

const EXEC_IN: EngineScriptPin = { name: "exec", typeId: "exec", direction: "in" };
const EXEC_OUT: EngineScriptPin = { name: "then", typeId: "exec", direction: "out" };

/** What the projection functions return: whether the point lands on the canvas, and where. */
const PROJECTION_OUT: readonly EngineScriptPin[] = [
  { name: "hit", typeId: "bool", direction: "out" },
  { name: "layerLocation", typeId: "vec2", direction: "out" },
  { name: "canvasPosition", typeId: "vec2", direction: "out" },
  { name: "distance", typeId: "float", direction: "out" },
];

/** The Layer Component's script members: its authored properties, its hosted content and the cursor projection onto it. */
export const LAYER_COMPONENT_SCRIPT_API: EngineClassScriptApi = {
  classId: "LayerComponent",
  variables: [
    { name: "Layer Actor Class", typeId: "class", typeClassId: "SceneLayerActor", propertyKey: "layerActorClassId" },
    { name: "Scene Layer Asset", typeId: "asset", typeClassId: "SceneLayer", propertyKey: "layerAssetGuid" },
    { name: "Space", typeId: "string", propertyKey: "space" },
    { name: "Draw Size", typeId: "vec2", propertyKey: "drawSize" },
    { name: "Pivot", typeId: "vec2", propertyKey: "pivot" },
    { name: "Pixels Per Unit", typeId: "float", propertyKey: "pixelsPerUnit" },
    { name: "Two Sided", typeId: "bool", propertyKey: "twoSided" },
    { name: "Receive Input", typeId: "bool", propertyKey: "receiveInput" },
    { name: "Manual Redraw", typeId: "bool", propertyKey: "manualRedraw" },
    { name: "Max Draw Distance", typeId: "float", propertyKey: "maxDrawDistance" },
    { name: "Z-Order", typeId: "int", propertyKey: "zOrder" },
  ],
  functions: [
    {
      name: "Get Layer Actor",
      runtime: "getLayerActor",
      description: "The Scene Layer Actor the component shows; empty for a Scene Layer asset or before it is created.",
      pins: [{ name: "actor", typeId: "object", typeClassId: "SceneLayerActor", direction: "out" }],
    },
    {
      name: "Get Scene Layer",
      runtime: "getLayerComponentSceneLayer",
      description: "The Scene Layer the component's content runs in, for either source.",
      pins: [{ name: "layer", typeId: "object", typeClassId: "SceneLayer", direction: "out" }],
    },
    {
      name: "Request Redraw",
      runtime: "requestLayerRedraw",
      description: "Draws a World component's canvas again on the next frame; for Manual Redraw.",
      pins: [EXEC_IN, EXEC_OUT],
    },
    {
      name: "Project Cursor To Layer Component",
      runtime: "projectCursorToLayerComponent",
      description: "Where the cursor lands on the component's canvas, as the last frame showed it.",
      searchAliases: ["cursor", "widget", "deproject"],
      pins: [EXEC_IN, EXEC_OUT, ...PROJECTION_OUT],
    },
    {
      name: "Project Touch To Layer Component",
      runtime: "projectTouchToLayerComponent",
      description: "Where a finger lands on the component's canvas, as the last frame showed it.",
      searchAliases: ["touch", "widget", "deproject"],
      pins: [EXEC_IN, EXEC_OUT, { name: "finger", typeId: "int", direction: "in" }, ...PROJECTION_OUT],
    },
  ],
};
