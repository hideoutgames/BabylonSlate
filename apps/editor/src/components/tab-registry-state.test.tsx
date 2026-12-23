import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { memo } from "react";
import { RegistryStateContext, useRegistryState } from "../context/document-context-hooks";
import type { RegistryState } from "../context/document-context-types";
import { TabRegistryState } from "./tab-registry-state";

vi.mock("../context/document-context", () => import("../context/document-context-hooks"));

afterEach(cleanup);

const registry = {} as RegistryState["assetRegistry"];
const state = (registryEpoch: number, assetRegistry = registry) =>
  ({ assetRegistry, registryEpoch, projectGuid: "project" }) as RegistryState;

describe("TabRegistryState", () => {
  const renders = { front: 0, behind: 0 };
  const Window = memo(function Window({ name }: { name: "front" | "behind" }) {
    renders[name] += 1;
    return <span data-testid={name}>{useRegistryState().registryEpoch}</span>;
  });
  const windows = { front: <Window name="front" />, behind: <Window name="behind" /> };
  const tabs = (value: RegistryState, live: "front" | "behind" = "front") => (
    <RegistryStateContext.Provider value={value}>
      {(["front", "behind"] as const).map((name) => <TabRegistryState key={name} live={live === name}>{windows[name]}</TabRegistryState>)}
    </RegistryStateContext.Provider>
  );
  const shown = () => [screen.getByTestId("front").textContent, screen.getByTestId("behind").textContent];

  it("renders a tab behind another nothing for a save, and brings it up to date as it comes to the front", () => {
    const view = render(tabs(state(1)));
    expect(shown()).toEqual(["1", "1"]);
    renders.front = renders.behind = 0;
    view.rerender(tabs(state(2)));
    view.rerender(tabs(state(3)));
    expect(renders).toEqual({ front: 2, behind: 0 });
    expect(shown()).toEqual(["3", "1"]);

    const saved = state(3);
    view.rerender(tabs(saved, "behind"));
    expect(shown()).toEqual(["3", "3"]);
    expect(renders.behind).toBe(1);
  });

  it("gives every tab another project's registry at once", () => {
    const view = render(tabs(state(1)));
    view.rerender(tabs(state(1, {} as RegistryState["assetRegistry"])));
    renders.behind = 0;
    view.rerender(tabs(state(7, {} as RegistryState["assetRegistry"])));
    expect(renders.behind).toBe(1);
    expect(shown()).toEqual(["7", "7"]);
  });
});
