import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EditorReadOnlyContext } from "./editor-read-only";
import { EntryListEditor } from "./entry-list-editor";
import { MultilineTextField } from "./multiline-text-field";
import { NamedListEditor } from "./named-list-editor";
import type { ValueInheritance } from "./value-inheritance";

afterEach(cleanup);

const editors: Array<[string, (inheritance?: ValueInheritance) => ReactNode]> = [
  ["a name list", (inheritance) => <NamedListEditor title="Options" values={["A"]} onChange={() => {}} inheritance={inheritance} data-testid="editor" />],
  ["an entry list", (inheritance) => <EntryListEditor title="Options" items={["A"]} onChange={() => {}} onAdd={() => {}} renderItem={({ item }) => item} inheritance={inheritance} data-testid="editor" />],
  ["a text area", (inheritance) => <MultilineTextField label="Options" value="A" onChange={() => {}} inheritance={inheritance} data-testid="editor" />],
];

it.each(editors)("greys %s while it follows, and offers Reset once it has its own", (_name, editor) => {
  const onReset = vi.fn();
  const greyed = () => screen.getByTestId("editor").hasAttribute("data-inherited-editor");
  const reset = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Reset Options" });
  const { rerender } = render(editor());
  expect([greyed(), reset()]).toEqual([false, null]);
  rerender(editor({ overridden: false, onReset }));
  expect([greyed(), reset()!.disabled]).toEqual([true, true]);
  rerender(editor({ overridden: true, onReset }));
  expect([greyed(), reset()!.disabled]).toEqual([false, false]);
  fireEvent.click(reset()!);
  expect(onReset).toHaveBeenCalledTimes(1);
  rerender(<EditorReadOnlyContext.Provider value={true}>{editor({ overridden: true, onReset })}</EditorReadOnlyContext.Provider>);
  expect(reset()).toBeNull();
});
