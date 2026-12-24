import { createMaterialPreviewPresenter, type MaterialPreviewPresenter } from "@haptic/render";
import { getAppSettingsSnapshot } from "../context/app-settings-context";

/**
 * The presenter of an asset editor's Preview: `createMaterialPreviewPresenter` following Engine Settings Half Rate When
 * Idle, as the editor viewports do (`attachViewportRenderGate`). Say with `present({ force })` what the person did, and
 * with `present({ motion })` what plays by itself, or an idle preview keeps its full rate or answers an edit late.
 */
export function createEditorPreviewPresenter(
  host: Parameters<typeof createMaterialPreviewPresenter>[0],
  canvas: HTMLCanvasElement,
  options: Omit<NonNullable<Parameters<typeof createMaterialPreviewPresenter>[2]>, "idleHalfRate"> = {},
): MaterialPreviewPresenter {
  return createMaterialPreviewPresenter(host, canvas, {
    ...options,
    idleHalfRate: () => getAppSettingsSnapshot().settings.viewportIdleHalfRate,
  });
}
