import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { AudioMixerPanel } from "./audio-mixer-board";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

const harness = vi.hoisted(() => ({ content: {} as Record<string, unknown>, commit: vi.fn() }));
vi.mock("../context/document-workspace-context", () => ({ useDocumentWorkspace: () => ({ documentId: "mixer" }) }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [{ id: "mixer", content: harness.content }],
  applyAssetDocumentChange: harness.commit,
  assetRegistry: { list: () => [
    { header: { guid: "music", name: "Music", type: "AudioChannel" }, path: "assets/music.channel.hasset" },
    { header: { guid: "steps", name: "Footsteps", type: "AudioChannel" }, path: "assets/steps.channel.hasset" },
  ] },
})));

afterEach(() => {
  cleanup();
  harness.commit.mockReset();
  harness.content = {};
});

const board = () => render(<AudioMixerPanel {...({} as IDockviewPanelProps)} />);
// Hidden until the browser has measured its track, which jsdom never does.
const fader = (strip: string) => within(screen.getByTestId(strip)).getByRole("slider", { hidden: true }) as HTMLInputElement;

describe("Audio Mixer window", () => {
  it("draws Global Volume and a strip per channel, each with its fader at its volume", () => {
    harness.content = { globalVolume: 0.8, channels: [{ channelGuid: "music", volume: 0.25 }, { channelGuid: "gone", volume: 1 }] };
    board();
    expect(screen.getAllByRole("region").map((strip) => strip.getAttribute("data-testid"))).toEqual(["audio-mixer-global", "audio-mixer-channel-0", "audio-mixer-channel-1"]);
    expect(screen.getByRole("region", { name: "Music" })).toBe(screen.getByTestId("audio-mixer-channel-0"));
    // A channel asset the project no longer has keeps its strip, under its number.
    expect(screen.getByRole("region", { name: "Channel 2" })).toBeTruthy();
    expect(fader("audio-mixer-global").value).toBe("0.8");
    expect(fader("audio-mixer-channel-0").value).toBe("0.25");
    expect(fader("audio-mixer-channel-0").getAttribute("aria-label")).toBe("Music Fader");
    expect(screen.queryByTestId("audio-mixer-empty-channels")).toBeNull();
  });

  it("moves one strip's volume as one undo entry, and removes a strip", () => {
    harness.content = { globalVolume: 1, channels: [{ channelGuid: "music", volume: 0.5 }, { channelGuid: "steps", volume: 0.5 }] };
    board();
    fireEvent.keyDown(fader("audio-mixer-channel-1"), { key: "End" });
    expect(harness.commit).toHaveBeenLastCalledWith(
      "mixer",
      expect.objectContaining({ channels: [{ channelGuid: "music", volume: 0.5 }, { channelGuid: "steps", volume: 1 }] }),
      "audio-mixer:channel:1:volume",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Music" }));
    expect(harness.commit).toHaveBeenLastCalledWith("mixer", expect.objectContaining({ channels: [{ channelGuid: "steps", volume: 0.5 }] }), undefined);
  });

  it("offers only channels no other strip has", async () => {
    harness.content = { globalVolume: 1, channels: [{ channelGuid: "music", volume: 1 }] };
    board();
    fireEvent.click(screen.getByTestId("audio-mixer-add-channel"));
    await screen.findByRole("option", { name: /Footsteps/ });
    expect(screen.queryByRole("option", { name: /Music/ })).toBeNull();
  });

  it("says what channels are for while there are none, and adds the picked one", async () => {
    harness.content = { globalVolume: 1, channels: [] };
    board();
    expect(screen.getByTestId("audio-mixer-empty-channels").textContent).not.toBe("");
    fireEvent.click(screen.getByTestId("audio-mixer-add-channel"));
    fireEvent.click(await screen.findByRole("option", { name: /Footsteps/ }));
    expect(harness.commit).toHaveBeenLastCalledWith("mixer", expect.objectContaining({ channels: [{ channelGuid: "steps", volume: 1 }] }), undefined);
  });
});

it("takes no edit of a read-only Audio Mixer", async () => {
  harness.content = { globalVolume: 1, channels: [{ channelGuid: "music", volume: 0.5 }] };
  render(<ReadOnlyEditor><AudioMixerPanel {...({} as IDockviewPanelProps)} /></ReadOnlyEditor>);
  expect(fader("audio-mixer-channel-0").disabled).toBe(true);
  await tryEveryCommand();
  expect(harness.commit).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
}, 15_000);
