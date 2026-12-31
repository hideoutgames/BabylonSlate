import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createRef } from "react";
import { PreviewBuildOverlay } from "./preview-build-overlay";

afterEach(() => {
  cleanup();
});

describe("PreviewBuildOverlay", () => {
  it("sandboxes the player frame so project code cannot navigate the editor or open dialogs", () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    render(<PreviewBuildOverlay src="/player/index.html?preview=1" iframeRef={iframeRef} onClose={() => {}} />);
    const frame = iframeRef.current!;
    const tokens = (frame.getAttribute("sandbox") ?? "").split(/\s+/);
    expect(tokens).toEqual(expect.arrayContaining(["allow-scripts", "allow-same-origin"]));
    for (const token of ["allow-top-navigation", "allow-top-navigation-by-user-activation", "allow-modals", "allow-forms"]) {
      expect(tokens).not.toContain(token);
    }
    // Sharing the editor's origin (web), Open URL still opens a tab.
    expect(tokens).toContain("allow-popups");
  });

  it("withholds popups from a player at its own origin and talks to it only by message", () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    render(<PreviewBuildOverlay src="https://player.example/player/index.html?preview=1" iframeRef={iframeRef} onClose={() => {}} />);
    const frame = iframeRef.current!;
    expect(frame.getAttribute("sandbox")?.split(/\s+/)).not.toContain("allow-popups");
    expect(frame.getAttribute("allow")).toContain("cross-origin-isolated");
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    fireEvent.click(screen.getByRole("button", { name: "Stats" }));
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ line: "showfps on" }), "https://player.example");
  });

  it("gives the game the keyboard once its page has loaded, as Play does, unless a debug tool took it meanwhile", () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    render(<PreviewBuildOverlay src="/player/index.html?preview=1" iframeRef={iframeRef} onClose={() => {}} />);
    fireEvent.load(iframeRef.current!);
    expect(document.activeElement).toBe(iframeRef.current);
    fireEvent.click(screen.getByRole("button", { name: "Console" }));
    const line = screen.getByRole("combobox", { name: /Console Command/i });
    line.focus();
    fireEvent.load(iframeRef.current!);
    expect(document.activeElement).toBe(line);
  });

  it("keeps winning command metadata and live actor context without clearing the catalog", () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const view = render(
      <PreviewBuildOverlay
        src="/player/index.html?preview=1"
        iframeRef={iframeRef}
        onClose={() => {}}
      />,
    );
    const frame = iframeRef.current!.contentWindow!;
    const post = vi.spyOn(frame, "postMessage");
    const receive = (data: unknown) =>
      act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            source: frame,
            origin: window.location.origin,
            data,
          }),
        ),
      );
    receive({
      type: "haptic-preview-console-catalog",
      commands: [
        {
          name: "heal",
          description: "Old Heal",
          parameters: [],
          category: "game",
        },
        {
          name: "heal",
          description: "Winning Heal",
          parameters: [
            { name: "mode", type: "enum", enumValues: ["full", "partial"] },
          ],
          category: "game",
        },
      ],
      scenes: ["Hub"],
      actors: ["Old Guard"],
    });
    fireEvent.click(view.getByRole("button", { name: "Console" }));
    expect(post).toHaveBeenCalledWith(
      { type: "haptic-preview-console-context" },
      window.location.origin,
    );
    const input = view.getByRole("combobox", { name: /Console Command/i });
    fireEvent.change(input, { target: { value: "help pa" } });
    expect(view.getByTestId("debug-console-suggest-pause")).toBeTruthy();
    fireEvent.change(input, { target: { value: "heal" } });
    expect(view.getAllByRole("option", { name: /heal/ })).toHaveLength(1);
    expect(view.getByRole("option", { name: /heal/ }).textContent).toContain(
      "Winning Heal",
    );
    receive({
      type: "haptic-preview-console-catalog",
      actors: ["New Scout"],
    });
    fireEvent.change(input, { target: { value: "inspect " } });
    expect(view.getByRole("option", { name: "New Scout" })).toBeTruthy();
    expect(view.queryByRole("option", { name: "Old Guard" })).toBeNull();
    fireEvent.change(input, { target: { value: "heal " } });
    expect(view.getByRole("option", { name: "full" })).toBeTruthy();
    fireEvent.change(input, { target: { value: "changescene " } });
    expect(view.getByRole("option", { name: "Hub" })).toBeTruthy();
  });

  it("opens a console, retains play warnings, and executes in the expected player frame", async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const onTrace = vi.fn();
    const view = render(
      <PreviewBuildOverlay
        src="/player/index.html?preview=1"
        iframeRef={iframeRef}
        onTrace={onTrace}
        onClose={() => undefined}
      />,
    );
    const frame = iframeRef.current!.contentWindow!;
    const post = vi.spyOn(frame, "postMessage");
    const receive = (data: unknown, source: Window = frame) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data,
          source,
          origin: window.location.origin,
        }),
      );
    receive(
      {
        type: "haptic-preview-console-event",
        command: {
          type: "log",
          severity: "warning",
          message: "Agent cannot reach goal",
        },
      },
      window,
    );
    receive({
      type: "haptic-preview-console-event",
      command: { type: "log", severity: "warning", message: "Path is partial" },
    });
    fireEvent.click(view.getByTestId("preview-build-tools-open"));
    await waitFor(() => expect(view.getByText(/Path is partial/)).toBeTruthy());
    // Lines commit per frame; once the accepted line shows, a line the source
    // check let through would show too.
    expect(view.queryByText(/Agent cannot reach goal/)).toBeNull();
    fireEvent.change(view.getByRole("combobox", { name: /Console Command/i }), {
      target: { value: "showpathfinding on" },
    });
    fireEvent.click(view.getByRole("button", { name: "Run" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "haptic-preview-console-request",
          line: "showpathfinding on",
        }),
        window.location.origin,
      ),
    );
    const request = post.mock.calls.find(
      ([value]) => value.type === "haptic-preview-console-request",
    )![0];
    receive({
      type: "haptic-preview-console-result",
      requestId: request.requestId,
      success: true,
      output: "Path Overlay Enabled",
    });
    await waitFor(() =>
      expect(view.getByText("Path Overlay Enabled")).toBeTruthy(),
    );
    const trace = { version: 1, frames: [], logs: [] };
    receive({
      type: "haptic-preview-console-event",
      command: { type: "trace", payload: trace },
    });
    fireEvent.click(view.getByRole("button", { name: "Close" }));
    fireEvent.click(view.getByRole("button", { name: "Stop" }));
    expect(onTrace).toHaveBeenCalledWith(trace);
  });

  it("invokes onClose from Stop so Preview Build can leave the editor", async () => {
    const onClose = vi.fn();
    const view = render(
      <PreviewBuildOverlay
        src="/player/index.html?preview=1"
        iframeRef={createRef<HTMLIFrameElement>()}
        onClose={onClose}
      />,
    );
    fireEvent.click(view.getByTestId("preview-build-close"));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("sends the player's logs, but not its diagnostics or prints, to the Output Log, and an error it logged to the console once", async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const onOutputLog = vi.fn();
    const view = render(<PreviewBuildOverlay src="/player/index.html?preview=1" iframeRef={iframeRef} onClose={() => undefined} onOutputLog={onOutputLog} />);
    const receive = (command: Record<string, unknown>) => act(() => window.dispatchEvent(new MessageEvent("message", {
      source: iframeRef.current!.contentWindow!, origin: window.location.origin,
      data: { type: "haptic-preview-console-event", command } })));
    receive({ type: "log", severity: "error", category: "Fuel", message: "Empty" });
    receive({ type: "diagnostic", severity: "error", message: "Empty", logged: true });
    receive({ type: "diagnostic", severity: "error", message: "Boom" });
    receive({ type: "print", message: "Hello" });
    receive({ type: "log", severity: "warning", message: "Audio could not start" });
    expect(onOutputLog.mock.calls).toEqual([["[Fuel] Error: Empty"], ["Warning: Audio could not start"]]);
    fireEvent.click(view.getByTestId("preview-build-tools-open"));
    await waitFor(() => expect(view.getAllByText(/Boom/)).toHaveLength(1));
    expect(view.getAllByText(/Empty/)).toHaveLength(1);
  });

  it("leaves Preview Build when the player reports that a quit command ended its session", async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const onClose = vi.fn();
    render(<PreviewBuildOverlay src="/player/index.html?preview=1" iframeRef={iframeRef} onClose={onClose} />);
    act(() => window.dispatchEvent(new MessageEvent("message", { source: iframeRef.current!.contentWindow!,
      origin: window.location.origin, data: { type: "haptic-preview-console-event", command: { type: "sessionEnded" } } })));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("drains through the shared owner's stop boundary once before detaching", async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const onTrace = vi.fn();
    const onLastTrace = vi.fn();
    const onClose = vi.fn();
    let beforeStop!: () => Promise<void>;
    const unregister = vi.fn();
    const view = render(<PreviewBuildOverlay src="/player/index.html?preview=1" iframeRef={iframeRef}
      onTrace={onTrace} onLastTrace={onLastTrace} onClose={onClose} registerBeforeStop={(finalize) => { beforeStop = finalize; return unregister; }} />);
    const receiveTrace = (payload: object) => act(() => window.dispatchEvent(new MessageEvent("message", { source: iframeRef.current!.contentWindow!,
      origin: window.location.origin, data: { type: "haptic-preview-console-event", command: { type: "trace", payload } } })));
    const [first, last] = [{ version: 1, frames: [], logs: [] }, { version: 1, frames: [], logs: [], seed: 2 }];
    receiveTrace(first);
    receiveTrace(last);
    // Each is handed over as it ends; the last opens once the session is over.
    expect(onTrace.mock.calls).toEqual([[first], [last]]);
    expect(onLastTrace).not.toHaveBeenCalled();
    await act(() => beforeStop());
    expect(onLastTrace).toHaveBeenCalledExactlyOnceWith(last);
    expect(onClose).not.toHaveBeenCalled();
    expect(iframeRef.current?.isConnected).toBe(true);
    view.unmount();
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(onTrace).toHaveBeenCalledTimes(2);
    expect(onLastTrace).toHaveBeenCalledTimes(1);
  });
});
