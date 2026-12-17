import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PlayFailedDialog, PlayPrepareDialog } from "./play-prepare-dialog";
import { ProjectRenderingDialog } from "./project-rendering-dialog";
import { SceneLoadingDialog } from "./scene-loading-dialog";
import { PreparingPreviewDialog } from "./preparing-preview-dialog";
import { NavBakeDialog } from "./nav-bake-dialog";
import { ImportProgressDialog } from "./import-progress-dialog";

afterEach(cleanup);

/** Presses Escape once focus has moved into the open dialog, as a person would after it appears. */
async function pressEscape() {
  for (let i = 0; i < 20 && !document.querySelector('[role="dialog"]')?.contains(document.activeElement); i++) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  }
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", code: "Escape" });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
}

const failures: Array<{ name: string; dialog: (close: () => void) => ReactElement }> = [
  { name: "Play Could Not Start", dialog: (close) => <PlayFailedDialog title="Play Could Not Start" reason="Main has no camera." onClose={close} /> },
  { name: "Rendering Update Failed", dialog: (close) => <ProjectRenderingDialog state={{ phase: "failed", error: new Error("GPU lost"), retryable: true } as never} onRetry={() => {}} onDismiss={close} /> },
  { name: "Scene Loading Failed", dialog: (close) => <SceneLoadingDialog open failed progress={null} phase="Loading Document" onRetry={() => {}} onDismiss={close} /> },
  { name: "Preview Build Failed", dialog: (close) => <PreparingPreviewDialog open phase="Saving" error="Disk full." onCancel={close} onRetry={() => {}} /> },
  { name: "navmesh bake error", dialog: (close) => <NavBakeDialog open phase="generating" error="Bake failed." onDismiss={close} /> },
];

describe("progress and failure dialogs", () => {
  it.each(failures)("$name closes on Escape, as its Close button does, and not on a press outside it", async ({ dialog }) => {
    const close = vi.fn();
    render(dialog(close));
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    const backdrop = document.querySelector('[data-slot="dialog-overlay"]');
    if (backdrop) {
      fireEvent.pointerDown(backdrop);
      fireEvent.click(backdrop);
    }
    expect(close).not.toHaveBeenCalled();
    await pressEscape();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each<{ name: string; dialog: (close: () => void) => ReactElement }>([
    { name: "Loading Scene", dialog: (close) => <SceneLoadingDialog open progress={40} phase="Loading Models" onRetry={() => {}} onDismiss={close} /> },
    { name: "Updating Rendering", dialog: (close) => <ProjectRenderingDialog state={{ phase: "preparing" } as never} onRetry={() => {}} onDismiss={close} /> },
    { name: "Preparing Preview", dialog: (close) => <PreparingPreviewDialog open phase="Saving" onCancel={close} /> },
    { name: "Baking navmesh", dialog: (close) => <NavBakeDialog open phase="generating" cancellable onCancel={close} onDismiss={close} /> },
    { name: "Importing", dialog: (close) => <ImportProgressDialog progress={{ title: "Importing", phase: "Reading a.png", completed: 0, total: 2, fraction: null, canceling: false }} onCancel={close} /> },
    { name: "Preparing Play", dialog: (close) => <PlayPrepareDialog open title="Preparing Play" phase="saving" dirtyNames={[]} onCancel={close} /> },
  ])("$name keeps running on Escape", async ({ dialog }) => {
    const close = vi.fn();
    render(dialog(close));
    await pressEscape();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
