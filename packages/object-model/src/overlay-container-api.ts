import { isOverlayScrollClass, isVirtualizedOverlayClass } from "@haptic/core";
import type { EngineScriptVariable } from "./engine-script-api";

const label = (property: string) => property.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase());
const all = (typeId: string, ...keys: string[]): EngineScriptVariable[] => keys.map(propertyKey => ({ name: label(propertyKey), typeId, propertyKey }));
const PADDING = ["paddingLeft", "paddingRight", "paddingTop", "paddingBottom"];

/** The script variables of the layout classes `overlayPanelBoxScriptVariables` leaves: the settings each lays out with. */
export function overlayContainerScriptVariables(classId: string): EngineScriptVariable[] {
  if (classId === "2DSpacerComponent" || classId === "2DMaskComponent") return all("float", "width", "height");
  const scrolls = isOverlayScrollClass(classId), virtualized = isVirtualizedOverlayClass(classId);
  const gap = scrolls || classId === "2DVerticalBoxComponent" || classId === "2DHorizontalBoxComponent";
  return [
    ...(virtualized ? [
      { name: "Item Class", typeId: "class", typeClassId: "SceneLayerActor", propertyKey: "itemClassId" },
      ...all("int", "itemCount", ...(classId === "2DVirtualizedGridComponent" ? ["columns"] : []), "overscan"),
      ...all("float", "itemWidth", "itemHeight"),
    ] : []),
    ...(classId === "2DSafeAreaComponent" ? [
      ...all("bool", "useSafeArea", "safeLeft", "safeRight", "safeTop", "safeBottom"),
      ...all("float", "insetLeft", "insetRight", "insetTop", "insetBottom"),
    ] : []),
    ...all("float", "width", "height", ...(gap ? ["gap"] : []), ...PADDING, ...(scrolls ? ["scrollX", "scrollY"] : [])),
    // A virtualized collection is always its Width by its Height, so its modes would do nothing (`overlayBoxFixedAxes`).
    ...all("string", ...(virtualized ? [] : ["widthMode", "heightMode"]), ...(scrolls ? ["scrollAxis"] : [])),
  ];
}
