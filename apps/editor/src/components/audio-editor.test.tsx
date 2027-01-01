import { strayReferences } from "@haptic/editor-kit/test-support/stray-references";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setEditorQuiet } from "../lib/editor-quiet";
import { AudioClips, AudioDetails, AudioPreview } from "./audio-editor";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

const audioIO = vi.hoisted(() => ({
  // A WAV by its signature.
  pick: vi.fn(async () => [{ name: "new.wav", bytes: new TextEncoder().encode("RIFF0000WAVE") }]),
  read: vi.fn(async () => new Uint8Array([1, 2, 3, 4])),
  write: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
}));
vi.mock("@haptic/vfs", async (original) => ({
  ...await original<typeof import("@haptic/vfs")>(),
  pickImportFiles: audioIO.pick,
}));
// Web Audio is the boundary: previews play through the in-memory backend.
vi.mock("@haptic/render", async (original) => {
  const render = await original<typeof import("@haptic/render")>();
  return { ...render, BabylonAudioPlaybackBackend: render.FakeAudioPlaybackBackend };
});

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: {
    list: () => [
      {
        header: { guid: "ch-1", name: "SFX", type: "AudioChannel" },
        path: "assets/SFX.channel.hasset",
      },
      {
        header: { guid: "att-1", name: "Near", type: "SoundAttenuation" },
        path: "assets/Near.atten.hasset",
      },
    ],
  },
  readAssetChunk: audioIO.read,
  writeAudioClipChunk: audioIO.write,
  removeAudioClipChunk: audioIO.remove,
})));

/** Web Audio whose clips decode to one second of silence. */
function stubAudioDecoder() {
  const decodeAudioData = vi.fn(async () => ({
    length: 4,
    sampleRate: 4,
    duration: 1,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(4),
  }));
  vi.stubGlobal("AudioContext", class {
    decodeAudioData = decodeAudioData;
    close = async () => {};
  });
  return decodeAudioData;
}

afterEach(() => {
  cleanup();
  setEditorQuiet(false);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Audio editor docks", () => {
  it("shows a failed project audio write without adding an unsaved clip", async () => {
    audioIO.write.mockRejectedValueOnce(new Error("Folder access revoked"));
    const onChange = vi.fn();
    render(<AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ clips: [{ chunkId: "source", name: "Jump", weight: 1 }] }} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("audio-add-clip"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Folder access revoked"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("audio-add-clip").hasAttribute("disabled")).toBe(false);
  });

  it("refuses a picked file that is not WAV, MP3 or OGG without adding a clip", async () => {
    audioIO.pick.mockResolvedValueOnce([{ name: "cover.png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }]);
    const onChange = vi.fn();
    render(<AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ clips: [{ chunkId: "source", name: "Jump", weight: 1 }] }} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("audio-add-clip"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("cover.png is not a WAV, MP3 or OGG file."));
    expect(audioIO.write).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("refuses an audio file name whose contents are not audio, as Import does", async () => {
    const onChange = vi.fn();
    render(<AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ clips: [{ chunkId: "source", name: "Jump", weight: 1 }] }} onChange={onChange} />);
    for (const bytes of [new Uint8Array(), new Uint8Array([7, 9, 200, 31, 5, 8])]) {
      audioIO.pick.mockResolvedValueOnce([{ name: "noise.wav", bytes }]);
      fireEvent.click(screen.getByTestId("audio-add-clip"));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("The file is not MP3, WAV or Ogg audio"));
      await waitFor(() => expect(screen.getByTestId("audio-add-clip").hasAttribute("disabled")).toBe(false));
    }
    expect(audioIO.write).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("audio-add-clip"));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ clips: [expect.anything(), expect.objectContaining({ name: "new" })] })));
    expect(audioIO.write).toHaveBeenCalledWith("assets/Jump.hasset", expect.any(String), expect.anything(), "audio/wav", expect.anything());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the clip listed when its project storage removal fails", async () => {
    audioIO.remove.mockRejectedValueOnce(new Error("Folder is offline"));
    const onChange = vi.fn();
    render(<AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ clips: [{ chunkId: "source", name: "Jump", weight: 1 }, { chunkId: "clip-1", name: "Second", weight: 1 }] }} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("audio-clip-1-remove"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Folder is offline"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("audio-clip-1-name").textContent).toBe("Second");
  });

  it("keeps an edit made while a clip removal is saving", async () => {
    let finishRemove = () => {};
    audioIO.remove.mockImplementationOnce(() => new Promise<void>((resolve) => { finishRemove = resolve; }));
    const onChange = vi.fn();
    const clips = [{ chunkId: "source", name: "Jump", weight: 1 }, { chunkId: "clip-1", name: "Second", weight: 1 }];
    const view = render(<AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ volume: 1, clips }} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("audio-clip-1-remove"));
    await waitFor(() => expect(audioIO.remove).toHaveBeenCalled());
    view.rerender(<AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ volume: 0.25, clips }} onChange={onChange} />);
    finishRemove();
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      volume: 0.25,
      clips: [expect.objectContaining({ chunkId: "source" })],
    }));
  });

  it("hides Pitch when Randomize Pitch is on and keeps min/max", () => {
    render(
      <AudioDetails
        payload={{ pitchRandom: true, pitchMin: 0.5, pitchMax: 1.5 }}
        assetName="Jump"
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("property-pitch")).toBeNull();
    expect(screen.getByTestId("property-pitchRandom")).toBeTruthy();
    expect(screen.getByTestId("property-pitchMin")).toBeTruthy();
    expect(screen.getByTestId("property-pitchMax")).toBeTruthy();
  });

  it("renders Playback Mode and reflects Decoded and Streamed states", () => {
    const view = render(
      <AudioDetails
        payload={{ playbackMode: "decoded" }}
        assetName="Theme"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("property-playbackMode").textContent).toContain("Decoded");
    view.rerender(
      <AudioDetails
        payload={{ playbackMode: "streamed" }}
        assetName="Theme"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("property-playbackMode").textContent).toContain("Streamed");
  });

  it("fills an empty source clip name as read-only text and keeps Weight editable", async () => {
    const onChange = vi.fn();
    render(
      <AudioClips
        path="assets/Jump.hasset"
        payload={{}}
        assetName="Jump"
        onChange={onChange}
      />,
    );
    const name = screen.getByTestId("audio-clip-0-name");
    expect(name.tagName).not.toBe("INPUT");
    expect(name.textContent).toBe("Jump");
    expect(screen.getByTestId("audio-clip-0-weight")).toBeTruthy();
    expect(screen.getByTestId("audio-add-clip")).toBeTruthy();
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          clips: [expect.objectContaining({ chunkId: "source", name: "Jump" })],
        }),
      );
    });
  });

  it("shows Play again when a clip change replaces the playing preview", async () => {
    const decodeAudioData = vi.fn(async () => {
      throw new Error("No audio decoder in tests");
    });
    vi.stubGlobal("AudioContext", class {
      decodeAudioData = decodeAudioData;
      close = async () => {};
    });
    const clips = [{ chunkId: "source", name: "Jump", weight: 1 }];
    const view = render(<AudioPreview path="assets/Jump.hasset" payload={{ clips }} />);
    // The first clip's waveform decodes once its bytes are cached.
    await waitFor(() => expect(decodeAudioData).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("audio-preview-play"));
    expect(screen.getByTestId("audio-preview-stop")).toBeTruthy();
    // A clip added in the Clips dock replaces the preview session, which stops the voice.
    view.rerender(
      <AudioPreview
        path="assets/Jump.hasset"
        payload={{ clips: [...clips, { chunkId: "clip-1", name: "Second", weight: 1 }] }}
      />,
    );
    expect(await screen.findByTestId("audio-preview-play")).toBeTruthy();
  });

  it("stops the preview when Play covers the editor", async () => {
    const decodeAudioData = stubAudioDecoder();
    const clips = [{ chunkId: "source", name: "Jump", weight: 1 }];
    render(<AudioPreview path="assets/Jump.hasset" payload={{ clips, loop: true }} />);
    await waitFor(() => expect(decodeAudioData).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("audio-preview-play"));
    expect(screen.getByTestId("audio-preview-stop")).toBeTruthy();
    act(() => setEditorQuiet(true));
    expect(screen.getByTestId("audio-preview-play")).toBeTruthy();
    // It does not start again on its own once the editor is back.
    act(() => setEditorQuiet(false));
    expect(screen.getByTestId("audio-preview-play")).toBeTruthy();
  });

  it("decodes a clip again at its next play when its waveform could not be decoded", async () => {
    const decodeAudioData = stubAudioDecoder();
    decodeAudioData.mockRejectedValueOnce(new Error("no audio device"));
    render(<AudioPreview path="assets/Jump.hasset" payload={{ clips: [{ chunkId: "source", name: "Jump", weight: 1 }] }} />);
    await waitFor(() => expect(decodeAudioData).toHaveBeenCalledTimes(1));
    await act(async () => {});
    fireEvent.click(screen.getByTestId("audio-preview-play"));
    await waitFor(() => expect(screen.getByTestId("audio-preview-duration").textContent).toBe("1.00 s"));
  });

  it("decodes a clip's waveform once, however often it plays", async () => {
    const decodeAudioData = stubAudioDecoder();
    const clips = [{ chunkId: "source", name: "Jump", weight: 1 }];
    render(<AudioPreview path="assets/Jump.hasset" payload={{ clips }} />);
    await waitFor(() => expect(screen.getByTestId("audio-preview-duration").textContent).toBe("1.00 s"));
    for (let play = 0; play < 3; play += 1) {
      fireEvent.click(screen.getByTestId("audio-preview-play"));
      fireEvent.click(screen.getByTestId("audio-preview-stop"));
    }
    expect(decodeAudioData).toHaveBeenCalledTimes(1);
  });
});

it("labels a clip's Weight in its own window while another sound is open", () => {
  const clips = <AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ clips: [{ chunkId: "source", name: "Jump", weight: 1 }] }} onChange={vi.fn()} />;
  render(<><div>{clips}</div><div data-testid="shown">{clips}</div></>);
  expect(strayReferences(screen.getByTestId("shown"))).toEqual([]);
});

it("takes no edit of a read-only Audio asset's clips", async () => {
  const onChange = vi.fn();
  render(<ReadOnlyEditor><AudioClips path="assets/Jump.hasset" assetName="Jump" payload={{ clips: [{ chunkId: "source", name: "Jump", weight: 1 }, { chunkId: "clip-2", name: "Jump B", weight: 1 }] }} onChange={onChange} /></ReadOnlyEditor>);
  await tryEveryCommand();
  expect((screen.getByTestId("audio-clip-1-weight") as HTMLInputElement).disabled).toBe(true);
  for (const edit of [onChange, audioIO.pick, audioIO.write, audioIO.remove]) expect(edit).not.toHaveBeenCalled();
}, 15_000);
