import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { PREVIEW_CONSOLE_CATALOG_MESSAGE, PREVIEW_CONSOLE_EVENT_MESSAGE, PREVIEW_CONSOLE_REQUEST_MESSAGE, PREVIEW_RESTARTING_MESSAGE } from "@haptic/exporter";
import { DiagnosticResultsStore } from "../services/diagnostic-results-store";
import { PreviewBuildOverlay } from "./preview-build-overlay";

const diagnostics = vi.hoisted(() => ({ store: null as DiagnosticResultsStore | null }));
vi.mock("../context/diagnostic-results-context", () => ({ useDiagnosticResultsStore: () => diagnostics.store }));

type Sent = { type: string; action?: string; client?: string; session?: string; requestId?: number; operation?: string; inputSuppressed?: boolean; line?: string };

beforeEach(() => { diagnostics.store = new DiagnosticResultsStore(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** The overlay over a player page that answers the tools as a game's page does; `restart` replaces it by a new one. */
function preview() {
  const iframeRef = createRef<HTMLIFrameElement>();
  const overlay = (error: string | null) => <PreviewBuildOverlay src="/player/index.html?preview=1" iframeRef={iframeRef} onClose={() => {}} error={error} />;
  const view = render(overlay(null));
  /** The page says that its game did not start. */
  const fails = (error: string) => act(async () => { view.rerender(overlay(error)); });
  const frame = iframeRef.current!.contentWindow!;
  const from = (data: unknown) => act(async () => { window.dispatchEvent(new MessageEvent("message", { data, source: frame, origin: window.location.origin })); });
  /** What each page was asked, by the page that received it; a page that is gone or still loading receives nothing. */
  const received: Record<string, Sent[]> = { first: [], second: [], nobody: [] };
  let page: "first" | "second" | "nobody" = "nobody";
  vi.spyOn(frame, "postMessage").mockImplementation(((message: Sent) => {
    received[page]!.push(message);
    const answer = page === "nobody" ? null
      : message.action === "open" ? { action: "ready", session: page }
        : message.action === "request" && message.session === page ? { action: "result", session: page, requestId: message.requestId, success: true } : null;
    if (answer) queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { type: message.type, client: message.client, ...answer }, source: frame, origin: window.location.origin })));
  }) as never);
  const loaded = async (name: "first" | "second") => { page = name; await from({ type: PREVIEW_CONSOLE_CATALOG_MESSAGE, commands: [], scenes: [], actors: [] }); };
  const restart = async () => { page = "nobody"; await from({ type: PREVIEW_RESTARTING_MESSAGE }); };
  const inputOf = (name: "first" | "second") => received[name]!.filter((message) => message.operation === "input").map((message) => message.inputSuppressed);
  return { from, received, loaded, restart, inputOf, fails };
}
const openConsole = () => act(async () => { fireEvent.click(screen.getByTestId("preview-build-tools-open")); });
const PROFILE = { durationMs: 10_000, byteBudget: 4 << 20 };

it("takes the open console's input from the restarted page too, and nothing while that page loads", async () => {
  const { received, loaded, restart, inputOf } = preview();
  await loaded("first");
  await openConsole();
  expect(inputOf("first")).toEqual([true]);
  await restart();
  await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
  expect(received.nobody!.filter((message) => message.action === "open" || message.action === "request")).toEqual([]);
  await loaded("second");
  expect(inputOf("second")).toEqual([true]);
});

it("records the restarted page with the Profiler, which says what goes on while that page loads", async () => {
  const { received, loaded, restart } = preview();
  const store = diagnostics.store!;
  await loaded("first");
  await act(async () => { await store.startProfile(PROFILE); });
  expect(received.first!.map((message) => message.operation)).toContain("profile-start");
  await restart();
  expect(store.getSnapshot().active).toBeNull();
  await act(async () => { await store.startProfile(PROFILE); });
  expect(store.getSnapshot()).toMatchObject({ active: null, error: "The game is starting again. Record once it runs." });
  await loaded("second");
  await act(async () => { await store.startProfile(PROFILE); });
  expect(received.second!.map((message) => message.operation)).toContain("profile-start");
  expect(store.getSnapshot()).toMatchObject({ active: "profile", error: null });
});

it("answers a console line that the first page took with it", async () => {
  const { received, loaded, restart } = preview();
  await loaded("first");
  await openConsole();
  fireEvent.change(screen.getByRole("combobox", { name: /Console Command/i }), { target: { value: "showpathfinding on" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run" })); });
  expect(received.first!.some((message) => message.type === PREVIEW_CONSOLE_REQUEST_MESSAGE)).toBe(true);
  await restart();
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText("The game started again before it answered.")).toBeTruthy();
});

it("shows Stats off after the restart, as the new page starts", async () => {
  const { from, loaded, restart } = preview();
  await loaded("first");
  await from({ type: PREVIEW_CONSOLE_EVENT_MESSAGE, command: { type: "setShowFps", enabled: true } });
  const stats = () => screen.getByRole("button", { name: /Stats/ }).getAttribute("aria-pressed");
  expect(stats()).toBe("true");
  await restart();
  expect(stats()).toBe("false");
});

it("holds what is typed, pressed and traced while the restarted page loads, and gives it to that page", async () => {
  const { received, loaded, restart } = preview();
  await loaded("first");
  await openConsole();
  await restart();
  fireEvent.change(screen.getByRole("combobox", { name: /Console Command/i }), { target: { value: "showpathfinding on" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run" })); });
  await act(async () => { fireEvent.click(screen.getByTestId("preview-build-stats-toggle")); });
  await act(async () => { void diagnostics.store!.startTrace(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.queryByText("Player did not respond to the command")).toBeNull();
  const lines = (page: "nobody" | "second") => received[page]!.filter((message) => message.type === PREVIEW_CONSOLE_REQUEST_MESSAGE).map((message) => message.line);
  expect(lines("nobody")).toEqual([]);
  await loaded("second");
  expect(lines("second")).toEqual(["showpathfinding on", "showfps on", "snapshot start"]);
  expect(screen.getByTestId("preview-build-stats-toggle").getAttribute("aria-pressed")).toBe("true");
});

it("says that a recording, a frame capture or a trace that the restart cut is lost", async () => {
  const { loaded, restart, from } = preview();
  const store = diagnostics.store!;
  await loaded("first");
  await openConsole();
  await act(async () => { await store.startProfile(PROFILE); });
  await restart();
  const lost = "The game started again, so the recording was lost. Record again once it runs.";
  expect(store.getSnapshot()).toMatchObject({ active: null, error: lost });
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText(lost)).toBeTruthy();
  await loaded("second");
  await from({ type: PREVIEW_CONSOLE_EVENT_MESSAGE, command: { type: "traceStarted" } });
  await restart();
  expect(store.getSnapshot()).toMatchObject({ tracing: null, error: "The game started again, so the trace was lost. Record again once it runs." });
});

it("says nothing of a recording when none ran", async () => {
  const { loaded, restart } = preview();
  await loaded("first");
  await restart();
  expect(diagnostics.store!.getSnapshot().error).toBeNull();
});

it("answers what it holds with the error when the restarted page does not start, and takes the next line", async () => {
  const { loaded, restart, fails } = preview();
  const store = diagnostics.store!;
  await loaded("first");
  await openConsole();
  await restart();
  const run = async (line: string) => {
    fireEvent.change(screen.getByRole("combobox", { name: /Console Command/i }), { target: { value: line } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run" })); });
  };
  await run("showpathfinding on");
  await act(async () => { fireEvent.click(screen.getByTestId("preview-build-stats-toggle")); });
  await act(async () => { void store.startTrace(); });
  await fails("WebGL is not available");
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  const answer = "The game did not start again: WebGL is not available";
  expect(screen.getByText(answer)).toBeTruthy();
  expect(store.getSnapshot()).toMatchObject({ tracing: null, error: answer });
  expect(screen.getByTestId("preview-build-stats-toggle").getAttribute("aria-pressed")).toBe("false");
  await run("help");
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.queryByText(/A command is still running/)).toBeNull();
});
