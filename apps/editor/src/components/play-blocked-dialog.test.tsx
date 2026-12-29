import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Diagnostic } from "@haptic/scripting";
import { PlayBlockedDialog } from "./play-blocked-dialog";

const error = (code: string, message: string): Diagnostic => ({ severity: "error", code, message, assetGuid: "a", graphId: "g" });
const diagnostics = [
  error("play.missing_asset", "2D Rich Text on \"Dialogue\" in Scene Layer \"HUD\" uses an asset that does not exist: X (Text)."),
  { ...error("compile.warning", "Unused variable"), severity: "warning" as const },
];

afterEach(cleanup);

describe("PlayBlockedDialog", () => {
  it("offers Play Anyway for compile errors and goes to a row's source", () => {
    const onPlayAnyway = vi.fn();
    const onNavigate = vi.fn();
    render(<PlayBlockedDialog open diagnostics={diagnostics} title="Compile Errors" description="Fix errors before Play."
      onOpenChange={() => {}} onNavigate={onNavigate} onPlayAnyway={onPlayAnyway} />);
    const dialog = screen.getByRole("alertdialog", { name: "Compile Errors" });
    // Only errors stop Play, so only they are listed.
    const rows = within(dialog).getAllByTestId("play-blocked-row");
    // Without names to resolve, the row reads the message, then the code and the raw asset id.
    expect(rows.map((row) => row.textContent)).toEqual([`Error${diagnostics[0]!.message}play.missing_asset a`]);
    fireEvent.click(rows[0]!);
    expect(onNavigate).toHaveBeenCalledWith(diagnostics[0]);
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Play Anyway" }));
    expect(onPlayAnyway).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the Play button, which lost it while it was disabled for starting Play", async () => {
    const props = { diagnostics, title: "Compile Errors", description: "Fix errors before Play.", onOpenChange: () => {}, onNavigate: () => {} };
    const page = (open: boolean) => <><button>Settings</button><button data-play-launch="">Play</button><PlayBlockedDialog open={open} {...props} /></>;
    const { rerender } = render(page(false));
    screen.getByRole("button", { name: "Settings" }).focus();
    const play = screen.getByRole("button", { name: "Play" });
    play.focus();
    play.blur();
    rerender(page(true));
    await waitFor(() => expect(screen.getByRole("alertdialog").contains(document.activeElement)).toBe(true));
    rerender(page(false));
    await waitFor(() => expect(document.activeElement).toBe(play));
  });

  it("lists only the errors that stop Play, leaving a wire to a missing pin to Compiler Results", () => {
    const blocking = error("node.unknown_type", "Node of an unknown type.");
    render(<PlayBlockedDialog open diagnostics={[error("ref.missing_pin", "A wire names a missing pin."), blocking]}
      title="Compile Errors" description="Fix errors before Play." onOpenChange={() => {}} onNavigate={() => {}} onPlayAnyway={() => {}} />);
    const dialog = screen.getByRole("alertdialog", { name: "Compile Errors" });
    expect(within(dialog).getAllByTestId("play-blocked-row").map((row) => row.textContent)).toEqual([`Error${blocking.message}node.unknown_type a`]);
  });

  it("names each row's Class and node, so rows from several Classes can be told apart, and goes to the row on a click", async () => {
    const compile = (path: string, nodeId: string, message: string): Diagnostic =>
      ({ severity: "error", code: "function.unknown", message, assetGuid: path, graphId: `graph:${path}`, nodeId });
    const rows = [
      compile("assets/Hero.hasset", "print", 'Function "Jump" is not declared.'),
      compile("assets/Game.hasset", "begin", 'Function "Jump" is not declared.'),
    ];
    const graph = (id: string, type: string) => ({ nodes: [{ id, type, position: { x: 0, y: 0 }, data: {} }], edges: [] });
    const assets = [
      { guid: "hero", path: "assets/Hero.hasset", name: "Hero", type: "Class" },
      { guid: "game", path: "assets/Game.hasset", name: "My Game Instance", type: "Class" },
    ];
    const onNavigate = vi.fn();
    render(<PlayBlockedDialog open diagnostics={rows} title="Compile Errors" description="Fix errors before Play."
      onOpenChange={() => {}} onNavigate={onNavigate} onPlayAnyway={() => {}}
      locationSources={{
        findAsset: (ref) => assets.find((asset) => asset.path === ref || asset.guid === ref),
        openContent: (asset) => asset.guid === "hero" ? graph("print", "debug.printString") : undefined,
        readContent: async () => graph("begin", "flow.event.beginPlay"),
      }} />);
    const dialog = screen.getByRole("alertdialog", { name: "Compile Errors" });
    await waitFor(() => expect(within(dialog).getAllByTestId("play-blocked-row").map((row) => row.textContent)).toEqual([
      'ErrorFunction "Jump" is not declared.function.unknown Hero › Print String',
      'ErrorFunction "Jump" is not declared.function.unknown My Game Instance › Event Begin Play',
    ]));
    fireEvent.click(within(dialog).getAllByTestId("play-blocked-row")[1]!);
    expect(onNavigate).toHaveBeenCalledWith(rows[1]);
  });

  it("names the line of an error in code once: in a Code asset's message, or beside an Execute Script node", () => {
    const at = (assetGuid: string, message: string): Diagnostic =>
      ({ severity: "error", code: "code.syntax", message, assetGuid, graphId: assetGuid, bodyLine: 12, bodyColumn: 5 });
    render(<PlayBlockedDialog open diagnostics={[at("Tools", "Line 12: Unexpected token."), at("Hero", "Unexpected token.")]}
      title="Compile Errors" description="Fix errors before Play." onOpenChange={() => {}} onNavigate={() => {}} />);
    const dialog = screen.getByRole("alertdialog", { name: "Compile Errors" });
    expect(within(dialog).getAllByTestId("play-blocked-row").map((row) => row.textContent)).toEqual([
      "ErrorLine 12: Unexpected token.code.syntax Tools", "ErrorUnexpected token.code.syntax Hero › Line 12:5",
    ]);
  });

  it("offers only Close when Play cannot run", () => {
    const onOpenChange = vi.fn();
    render(<PlayBlockedDialog open diagnostics={diagnostics} title="Play Could Not Start" description="Required assets are missing."
      onOpenChange={onOpenChange} onNavigate={() => {}} />);
    const dialog = screen.getByRole("alertdialog", { name: "Play Could Not Start" });
    expect(within(dialog).getByText("Required assets are missing.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Play Anyway" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
  });
});
