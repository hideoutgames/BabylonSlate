import { describe, expect, it, vi } from "vitest";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { createEditorPreviewPresenter } from "./editor-preview-presenter";

const presenters = vi.hoisted(() => ({ options: [] as Array<{ idleHalfRate?: () => boolean; maxFps?: number }> }));
vi.mock("@haptic/render", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render")>()),
  createMaterialPreviewPresenter: (_host: unknown, _canvas: unknown, options: { idleHalfRate?: () => boolean }) => {
    presenters.options.push(options);
    return { present: () => {}, dispose: () => {} };
  },
}));

describe("createEditorPreviewPresenter", () => {
  it("follows Engine Settings Half Rate When Idle while the preview is open", () => {
    createEditorPreviewPresenter({} as never, {} as never, { maxFps: 30 });
    const options = presenters.options.at(-1)!;
    expect(options.maxFps).toBe(30);
    expect(options.idleHalfRate!()).toBe(true);
    receiveActiveAppSettingsUpdate({ viewportIdleHalfRate: false });
    expect(options.idleHalfRate!()).toBe(false);
    receiveActiveAppSettingsUpdate({ viewportIdleHalfRate: true });
    expect(options.idleHalfRate!()).toBe(true);
  });
});
