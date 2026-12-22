import {
  DEFAULT_CAMERA_FAR_CLIP,
  DEFAULT_CAMERA_FIELD_OF_VIEW,
  DEFAULT_CAMERA_NEAR_CLIP,
  DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
  UNITS_PER_METRE,
  cameraFitsTwoDDepth,
  normalizeRenderTargetCaptureProperties,
  parseSpringArmProperties,
  RENDER_TARGET_CAPTURE_QUALITIES,
  RENDER_TARGET_CAPTURE_QUALITY_LABELS,
  SPRING_ARM_LAG_SPEED_LIMITS,
  SPRING_ARM_LENGTH_LIMITS,
  SPRING_ARM_PROBE_CHANNELS,
  SPRING_ARM_PROBE_RETURN_SPEED_LIMITS,
  SPRING_ARM_PROBE_SIZE_LIMITS,
  type SerializedComponent,
  UPDATE_RATE_LABELS,
  UPDATE_RATES,
} from "@haptic/core";
import { humanizePropertyLabel, type PropertyRow } from "@haptic/editor-kit";
import {
  FINE_LENGTH_ROW,
  WORLD_LENGTH_ROW,
  asNumber,
  assetRow,
  genericRows,
  rowId,
  sliderRow,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "./component-property-row-helpers";
import { PIXEL_MATCHED_SIZE_HINT, pixelMatchedSizeStatus } from "./pixel-matched-camera-status";

export function cameraPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context?: ComponentPropertyContext,
): PropertyRow[] {
  const orthographicSize = asNumber(component.properties.orthographicSize, DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE);
  const pixelMatched = context?.pixelMatchedCamera ?? null;
  const nearClip = asNumber(component.properties.nearClip, DEFAULT_CAMERA_NEAR_CLIP);
  const farClip = asNumber(component.properties.farClip, DEFAULT_CAMERA_FAR_CLIP);
  const projectionMode =
    component.properties.projectionMode === "orthographic"
      ? "orthographic"
      : "perspective";
  return [
    {
      kind: "enum",
      id: rowId(actorId, component.id, "projectionMode"),
      label: "Projection Mode",
      value: projectionMode,
      options: [
        { value: "perspective", label: "Perspective" },
        { value: "orthographic", label: "Orthographic" },
      ],
      onChange: (next) => update("projectionMode", next),
    },
    ...(projectionMode === "perspective" ? [{ ...sliderRow(
      actorId,
      component.id,
      "fieldOfView",
      "Field of View",
      asNumber(component.properties.fieldOfView, DEFAULT_CAMERA_FIELD_OF_VIEW),
      1,
      179,
      update,
      1,
      DEFAULT_CAMERA_FIELD_OF_VIEW,
    ), unit: "deg" }] : [{ ...sliderRow(
      actorId,
      component.id,
      "orthographicSize",
      "Orthographic Size",
      orthographicSize,
      0.1 * UNITS_PER_METRE,
      50 * UNITS_PER_METRE,
      update,
      1,
      DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
    ), ...(pixelMatched ? { description: PIXEL_MATCHED_SIZE_HINT, status: pixelMatchedSizeStatus(2 * orthographicSize, pixelMatched) } : {}) }]),
    // An orthographic camera in a 2D Scene fits its planes to the content, so its clip planes do not apply.
    ...(cameraFitsTwoDDepth(context?.viewportMode, projectionMode) ? [] : clipPlaneRows(actorId, component, update, nearClip, farClip)),
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "attemptPossessViewTarget"),
      label: "Attempt Possess View Target",
      value: component.properties.attemptPossessViewTarget === true,
      defaultValue: false,
      onChange: (next) => update("attemptPossessViewTarget", next),
    },
    ...genericRows(
      actorId,
      component,
      update,
      new Set([
        "fieldOfView",
        "orthographicSize",
        "projectionMode",
        "nearClip",
        "farClip",
        "attemptPossessViewTarget",
      ]),
    ),
  ];
}

/** A Camera's Near Clip and Far Clip rows; each must stay on its side of the other. */
function clipPlaneRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  nearClip: number,
  farClip: number,
): PropertyRow[] {
  return [
    {
      kind: "number",
      id: rowId(actorId, component.id, "nearClip"),
      label: "Near Clip",
      ...FINE_LENGTH_ROW,
      value: nearClip,
      min: 0.001 * UNITS_PER_METRE,
      validate: (next) => next >= farClip ? "Near Clip must be less than Far Clip." : undefined,
      onChange: (next) => {
        if (next < farClip) update("nearClip", next);
      },
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "farClip"),
      label: "Far Clip",
      ...WORLD_LENGTH_ROW,
      value: farClip,
      min: 0.01 * UNITS_PER_METRE,
      validate: (next) => next <= nearClip ? "Far Clip must be greater than Near Clip." : undefined,
      onChange: (next) => {
        if (next > nearClip) update("farClip", next);
      },
    },
  ];
}

export function springArmPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  const properties = parseSpringArmProperties(component.properties);
  const lagSpeedRow = (key: "locationLagSpeed" | "rotationLagSpeed", label: string, enabled: boolean): PropertyRow => ({
    kind: "number", id: rowId(actorId, component.id, key), label, value: properties[key],
    min: SPRING_ARM_LAG_SPEED_LIMITS[0], max: SPRING_ARM_LAG_SPEED_LIMITS[1], sensitivity: 0.1, disabled: !enabled,
    description: "Higher values catch up faster. The lag is frame-rate independent.", onChange: (next) => update(key, next) });
  return [
    { kind: "number", id: rowId(actorId, component.id, "armLength"), label: "Arm Length", value: properties.armLength,
      min: SPRING_ARM_LENGTH_LIMITS[0], max: SPRING_ARM_LENGTH_LIMITS[1], sensitivity: 5,
      description: "Distance behind the arm's origin, along its local -Z axis, where child components attach.", onChange: (next) => update("armLength", next) },
    { kind: "boolean", id: rowId(actorId, component.id, "enableLocationLag"), label: "Enable Location Lag", value: properties.enableLocationLag,
      description: "During Play, the arm trails behind its target position and children move smoothly.", onChange: (next) => update("enableLocationLag", next) },
    lagSpeedRow("locationLagSpeed", "Location Lag Speed", properties.enableLocationLag),
    { kind: "number", id: rowId(actorId, component.id, "maxLocationLagDistance"), label: "Max Location Lag Distance", value: properties.maxLocationLagDistance,
      min: 0, sensitivity: 5, disabled: !properties.enableLocationLag,
      description: "Furthest the arm may trail its target. 0 means unlimited.", onChange: (next) => update("maxLocationLagDistance", next) },
    { kind: "boolean", id: rowId(actorId, component.id, "enableRotationLag"), label: "Enable Rotation Lag", value: properties.enableRotationLag,
      description: "During Play, the arm eases toward its target rotation and children swing smoothly.", onChange: (next) => update("enableRotationLag", next) },
    lagSpeedRow("rotationLagSpeed", "Rotation Lag Speed", properties.enableRotationLag),
    { kind: "boolean", id: rowId(actorId, component.id, "drawDebugLag"), label: "Draw Debug Lag", value: properties.drawDebugLag,
      description: "During Play, draw the target arm (yellow), the lagged arm (green), the lag offset (red), and recent socket trails.", onChange: (next) => update("drawDebugLag", next) },
    { kind: "boolean", id: rowId(actorId, component.id, "cameraProbe"), label: "Camera Probe", value: properties.cameraProbe,
      description: "During Play, pulls the arm in front of anything that blocks it, so a child camera never ends up inside a wall.", onChange: (next) => update("cameraProbe", next) },
    { kind: "number", id: rowId(actorId, component.id, "probeSize"), label: "Probe Size", value: properties.probeSize,
      min: SPRING_ARM_PROBE_SIZE_LIMITS[0], max: SPRING_ARM_PROBE_SIZE_LIMITS[1], sensitivity: 1, disabled: !properties.cameraProbe,
      description: "Radius of the probe sphere: how far the camera stays from what blocks it.", onChange: (next) => update("probeSize", next) },
    { kind: "enum", id: rowId(actorId, component.id, "probeChannel"), label: "Probe Channel", value: properties.probeChannel,
      options: SPRING_ARM_PROBE_CHANNELS.map((channel) => ({ value: channel, label: channel })), disabled: !properties.cameraProbe,
      description: "What blocks the probe. Static is level geometry. It never hits triggers or the arm's own actor.", onChange: (next) => update("probeChannel", next) },
    { kind: "number", id: rowId(actorId, component.id, "probeReturnSpeed"), label: "Probe Return Speed", value: properties.probeReturnSpeed,
      min: SPRING_ARM_PROBE_RETURN_SPEED_LIMITS[0], max: SPRING_ARM_PROBE_RETURN_SPEED_LIMITS[1], sensitivity: 0.1, disabled: !properties.cameraProbe,
      description: "How fast the arm grows back once the way clears. 0 returns at once; pulling in is always instant.", onChange: (next) => update("probeReturnSpeed", next) },
  ];
}

export function renderTargetCapturePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const capture = normalizeRenderTargetCaptureProperties(component.properties);
  return [
    assetRow(actorId, component, "renderTargetGuid", "Render Target", ["RenderTarget"], update, context, "Pick Render Target"),
    {
      kind: "enum", id: rowId(actorId, component.id, "quality"), label: "Quality", value: capture.quality,
      defaultValue: "fast",
      options: RENDER_TARGET_CAPTURE_QUALITIES.map((value) => ({ value, label: RENDER_TARGET_CAPTURE_QUALITY_LABELS[value] })),
      description: "Fast draws a lightweight pass. High Quality renders like a camera here, with its own sun shadows, water refraction, ambient occlusion and outlines, and leaves tone mapping, bloom, vignette, color grading and post-processing to the view that shows the image, so a monitor in the world matches the scene around it. Full Quality also applies them, as a camera's own image does. Both differ from a camera only in planar water mirrors, and in which lights shine and which point and spot lights cast shadows when more ask than the device allows. Both cost about a second camera, including their own sun shadow maps each captured frame: keep their Render Target at 512 × 512 or smaller, and turn off Capture Every Frame for images that rarely change. Scene Color targets only.",
      onChange: (value) => update("quality", value),
    },
    ...(["enabled", "captureEveryFrame", "captureOnlyActors"] as const).flatMap((key): PropertyRow[] => [{
      kind: "boolean", id: rowId(actorId, component.id, key), label: humanizePropertyLabel(key), value: capture[key],
      defaultValue: key !== "captureOnlyActors",
      ...(key === "captureEveryFrame" ? { description: "Disable automatic captures and request captures from a NodeGraph." } : {}),
      ...(key === "captureOnlyActors" ? { description: "Capture only the actors in Capture Actors. An empty enabled list captures nothing." } : {}),
      onChange: (value) => update(key, value),
    }, ...(key === "captureEveryFrame" ? [{
      kind: "enum", id: rowId(actorId, component.id, "updateRate"), label: "Update Rate", value: capture.updateRate,
      defaultValue: "everyFrame", disabled: !capture.captureEveryFrame,
      options: UPDATE_RATES.map((value) => ({ value, label: UPDATE_RATE_LABELS[value] })),
      description: "In Play, a lower rate keeps the last image on skipped frames; the editor draws every frame.",
      onChange: (value) => update("updateRate", value),
    } satisfies PropertyRow] : [])]),
    ...([
      ["fieldOfView", "Field of View", 1, 179], ["nearClip", "Near Clip", 0.001 * UNITS_PER_METRE, 999999 * UNITS_PER_METRE], ["farClip", "Far Clip", 0.002 * UNITS_PER_METRE, 1000000 * UNITS_PER_METRE],
    ] as const).map(([key, label, min, max]): PropertyRow => ({
      kind: "number", id: rowId(actorId, component.id, key), label, value: capture[key], min, max,
      ...(key === "nearClip" ? FINE_LENGTH_ROW : key === "farClip" ? WORLD_LENGTH_ROW : {}),
      onChange: (value) => update(key, value),
    })),
  ];
}
