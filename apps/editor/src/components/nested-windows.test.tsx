import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "@haptic/ui/components/alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "@haptic/ui/components/dialog";
import { Sheet, SheetContent, SheetTitle } from "@haptic/ui/components/sheet";
import { afterEach, expect, it, vi } from "vitest";

afterEach(cleanup);

/** What lies over the windows below the upper one, and takes the press beside it. */
const shields = () => document.querySelectorAll<HTMLElement>('[data-slot="dialog-shield"]');
const press = (element: Element) => act(() => {
  fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" });
  fireEvent.mouseDown(element, { button: 0 });
  fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" });
  fireEvent.mouseUp(element, { button: 0 });
  fireEvent.click(element, { button: 0 });
});

it.each([
  ["a dialog", (close: () => void) => <Dialog open onOpenChange={close}><DialogContent><DialogTitle>Upper</DialogTitle></DialogContent></Dialog>, 1],
  ["a sheet", (close: () => void) => <Sheet open onOpenChange={close}><SheetContent><SheetTitle>Upper</SheetTitle></SheetContent></Sheet>, 1],
  // A question waits for its answer.
  ["an alert", (close: () => void) => <AlertDialog open onOpenChange={close}><AlertDialogContent><AlertDialogTitle>Upper</AlertDialogTitle></AlertDialogContent></AlertDialog>, 0],
] as const)("covers the window under %s, where a press closes the upper one at most", (_what, upper, closes) => {
  const closeUpper = vi.fn(), closeLower = vi.fn();
  render(<Dialog open onOpenChange={closeLower}><DialogContent><DialogTitle>Lower</DialogTitle><button>Create</button>{upper(closeUpper)}</DialogContent></Dialog>);
  expect(shields()).toHaveLength(1);
  const [shield] = shields();
  // After the lower window in the page, and as high, so over it; the upper window comes after it.
  const follows = (before: Node, after: Node) => Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect([follows(screen.getByText("Lower"), shield!), follows(shield!, screen.getByText("Upper"))]).toEqual([true, true]);
  press(shield!);
  expect([closeUpper.mock.calls.length, closeLower.mock.calls.length]).toEqual([closes, 0]);
});

it("covers nothing under a window of its own, nor under a tool that leaves the rest usable", () => {
  render(<Dialog open><DialogContent><DialogTitle>Only</DialogTitle>
    <Sheet open modal={false}><SheetContent showOverlay={false}><SheetTitle>Tool</SheetTitle></SheetContent></Sheet></DialogContent></Dialog>);
  expect(shields()).toHaveLength(0);
});
