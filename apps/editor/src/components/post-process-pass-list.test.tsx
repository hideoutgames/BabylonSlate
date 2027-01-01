import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { strayReferences } from "@haptic/editor-kit/test-support/stray-references";
import { PostProcessPassList } from "./post-process-pass-list";
import { whatEdits } from "../testing/try-every-command";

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

it("takes no edit of a read-only list of passes", async () => {
  const onChange = vi.fn();
  const { readOnly, unreached } = await whatEdits(() => (
    <PostProcessPassList idPrefix="scene-post-process" title="Post-Processing" scalable assets={[]} materialAssets={[{ guid: "grade", name: "Grade", type: "Material", path: "assets/Grade.hasset" }] as never}
      entries={[{ id: "first", materialGuid: "grade", enabled: true }, { id: "second", materialGuid: "grade", enabled: false }]} onChange={onChange} />
  ), () => onChange.mock.calls.length, ["Pass 1 Enabled", "Pass 2 Scalable Resolution", "Move row 1 down", "Remove row 2", "choice: GradeMaterial, assets/Grade.hasset"]);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
}, 15_000);
