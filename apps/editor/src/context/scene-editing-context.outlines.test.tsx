import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { SceneEditingProvider, useSceneEditing } from "./scene-editing-context";

const wrapper = ({ children }: { children: ReactNode }) => (
  <SceneEditingProvider documentId="scene:assets/Main.scene.hasset" documentGridVisible>{children}</SceneEditingProvider>
);

describe("Show Outlines session state", () => {
  it("starts on, turns off and on, and is not kept by a new viewport session", () => {
    const first = renderHook(() => useSceneEditing(), { wrapper });
    expect(first.result.current.outlinesVisible).toBe(true);
    act(() => first.result.current.setOutlinesVisible(false));
    expect(first.result.current.outlinesVisible).toBe(false);
    // Selection changes leave it alone.
    act(() => first.result.current.selectActor("actor-1"));
    expect(first.result.current.outlinesVisible).toBe(false);
    act(() => first.result.current.setOutlinesVisible(true));
    expect(first.result.current.outlinesVisible).toBe(true);
    act(() => first.result.current.setOutlinesVisible(false));
    first.unmount();
    // Session-only, as Show Collisions: a remounted provider for the same document starts on again.
    const second = renderHook(() => useSceneEditing(), { wrapper });
    expect(second.result.current.outlinesVisible).toBe(true);
  });
});
