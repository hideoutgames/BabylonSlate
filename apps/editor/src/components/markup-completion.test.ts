import { afterEach, describe, expect, it } from "vitest";
import { CompletionContext, type Completion, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markupCompletions } from "./markup-completion";

// jsdom lays nothing out; CodeMirror measures text ranges when it sizes (wrapped) lines.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

/** The completion result for `text` with the caret at `|`. */
function at(text: string, explicit = false): CompletionResult | null {
  const pos = text.indexOf("|");
  const doc = text.replace("|", "");
  return markupCompletions(new CompletionContext(EditorState.create({ doc }), pos, explicit)) as CompletionResult | null;
}

const labels = (result: CompletionResult | null) => result?.options.map((option) => option.label) ?? null;

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

/** Picks the option labelled `label` at the caret `|` in `text`, as the list does; returns the text with the caret marked. */
function pick(text: string, label: string): string {
  const pos = text.indexOf("|");
  const doc = text.replace("|", "");
  const result = markupCompletions(new CompletionContext(EditorState.create({ doc }), pos, true))!;
  const option = result.options.find((entry) => entry.label === label)!;
  view = new EditorView({ state: EditorState.create({ doc, selection: { anchor: pos } }) });
  (option.apply as (view: EditorView, completion: Completion, from: number, to: number) => void)(view, option, result.from, result.to ?? pos);
  const next = view.state.doc.toString();
  const caret = view.state.selection.main.head;
  return `${next.slice(0, caret)}|${next.slice(caret)}`;
}

describe("markupCompletions", () => {
  it("stays closed while typing running text and lists every tag when asked", () => {
    expect(at("Hello|")).toBeNull();
    expect(at("[b]Hi[/b] there|")).toBeNull();
    const asked = at("Hello |", true)!;
    expect(asked.from).toBe(6);
    expect(asked.to).toBe(6);
    expect(labels(asked)).toEqual([
      "Bold", "Italic", "Underline", "Color", "Size", "Outline", "Outline Color",
      "Image", "Pause", "Shake", "Wave", "Hover", "Rotate",
    ]);
  });

  it("opens inside a tag, over the whole fragment, with the tags its name starts", () => {
    const result = at("Say [co|");
    expect(result).toMatchObject({ from: 4, to: 7, filter: false });
    expect(result!.options.map(({ label, detail }) => ({ label, detail }))).toEqual([{ label: "Color", detail: "[color=green]" }]);
    expect(labels(at("[|"))).toHaveLength(13);
  });

  it("lists colours after [color= and attributes after a space in [img] and [wave]", () => {
    expect(labels(at("[color=gr|"))).toEqual(["gray", "grey", "green"]);
    expect(labels(at("[color=#|"))).toEqual(["#RRGGBB"]);
    expect(labels(at("[img=|"))).toEqual(["Paste Asset Reference"]);
    expect(labels(at("[img=guid-1 |"))).toEqual(["size"]);
    expect(labels(at("[wave=2 |"))).toEqual(["intensity"]);
  });

  it("offers nothing for an unknown tag or a value it has no suggestions for", () => {
    expect(at("[zzz|")).toBeNull();
    expect(at("[size=1|")).toBeNull();
    expect(at("[zzz|", true)).toBeNull();
  });

  it("groups options in the tag catalog's order", () => {
    const sections = at("[|")!.options.map((option) => option.section);
    expect([...new Set(sections.map((section) => typeof section === "object" ? `${section.rank} ${section.name}` : section))])
      .toEqual(["0 Style", "1 Image", "2 Reveal", "3 Effects"]);
  });

  it("writes the picked tag over the fragment and leaves the caret where its value or text goes", () => {
    expect(pick("Say [co|!", "Color")).toBe("Say [color=|][/color]!");
    expect(pick("[|", "Bold")).toBe("[b]|[/b]");
    expect(pick("Hi |", "Italic")).toBe("Hi [i]|[/i]");
    expect(pick("[pa|", "Pause")).toBe("[pause=|]");
    expect(pick("[color=gr|", "green")).toBe("[color=green]|[/color]");
    // The value of the tag Color just wrote: its `]` and close stay single.
    expect(pick("[color=gr|][/color]", "green")).toBe("[color=green]|[/color]");
    expect(pick("[color=|", "#RRGGBB")).toBe("[color=#|][/color]");
    expect(pick("[img=guid-1 |", "size")).toBe("[img=guid-1 size=|]");
  });

  it("follows typing after an asked-for list: the next letter of running text closes it, a [ lists tags", () => {
    const asked = at("Hi |", true)!;
    const typed = (doc: string) => asked.update!(asked, 3, doc.length, new CompletionContext(EditorState.create({ doc }), doc.length, false));
    expect(typed("Hi t")!.options).toEqual([]);
    expect(labels(typed("Hi ["))).toHaveLength(13);
    expect(labels(typed("Hi [b"))).toEqual(["Bold"]);
  });
});
