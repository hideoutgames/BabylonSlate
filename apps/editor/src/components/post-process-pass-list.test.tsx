import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { strayReferences } from "@haptic/editor-kit/test-support/stray-references";
import { PostProcessPassList } from "./post-process-pass-list";

afterEach(cleanup);

it("switches a pass of its own list while another tab shows a list with the same passes", () => {
  const changed = { hidden: vi.fn(), shown: vi.fn() };
  const list = (tab: "hidden" | "shown") => (
    <div data-testid={tab}>
      <PostProcessPassList idPrefix="scene-post-process" title="Post-Processing" scalable assets={[]} materialAssets={[]}
        entries={[{ id: "pass", materialGuid: "grade", enabled: true }]} onChange={changed[tab]} />
    </div>
  );
  render(<>{list("hidden")}{list("shown")}</>);
  const shown = within(screen.getByTestId("shown"));
  expect(strayReferences(screen.getByTestId("shown"))).toEqual([]);
  fireEvent.click(shown.getByText("Enabled"));
  expect(changed.shown.mock.calls[0]?.[0]).toMatchObject([{ id: "pass", enabled: false }]);
  expect(changed.hidden).not.toHaveBeenCalled();
  expect(shown.getByLabelText("Pass 1 Material")).toBe(shown.getByTestId("scene-post-process-0-material"));
});
