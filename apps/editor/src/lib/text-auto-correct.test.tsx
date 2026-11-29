import { afterEach, describe, expect, it } from "vitest";
import { setTextAutoCorrect } from "./text-auto-correct";

function add(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

function attributes(element: Element | null) {
  return {
    autocorrect: element?.getAttribute("autocorrect") ?? null,
    autocapitalize: element?.getAttribute("autocapitalize") ?? null,
    spellcheck: element?.getAttribute("spellcheck") ?? null,
  };
}

const OFF = { autocorrect: "off", autocapitalize: "off", spellcheck: "false" };
const AUTHORED = { autocorrect: null, autocapitalize: null, spellcheck: null };

/** MutationObserver callbacks run as a microtask after the change. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("setTextAutoCorrect", () => {
  afterEach(() => {
    setTextAutoCorrect(true);
    document.body.replaceChildren();
  });

  it("turns auto-correction off in every kind of text field already in the document", () => {
    const host = add(`
      <input id="typeless">
      <input id="text" type="text"><input id="search" type="search"><input id="url" type="url">
      <input id="email" type="email"><input id="tel" type="tel"><input id="password" type="password">
      <textarea id="area"></textarea>
      <div id="editable" contenteditable="true"></div><div id="bare" contenteditable></div>`);
    setTextAutoCorrect(false);
    for (const id of ["typeless", "text", "search", "url", "email", "tel", "password", "area", "editable", "bare"]) {
      expect(attributes(host.querySelector(`#${id}`)), id).toEqual(OFF);
    }
  });

  it("leaves non-text controls alone", () => {
    const host = add(`
      <input id="checkbox" type="checkbox"><input id="range" type="range"><input id="color" type="color">
      <input id="file" type="file"><input id="number" type="number"><div id="static" contenteditable="false"></div>
      <button id="button"></button>`);
    setTextAutoCorrect(false);
    for (const id of ["checkbox", "range", "color", "file", "number", "static", "button"]) {
      expect(attributes(host.querySelector(`#${id}`)), id).toEqual(AUTHORED);
    }
  });

  it("turns it off in fields added later, nested ones included, and stops once turned back on", async () => {
    setTextAutoCorrect(false);
    const direct = document.createElement("input");
    document.body.append(direct);
    const panel = add(`<section><label>Name <input id="nested"></label><textarea id="notes"></textarea></section>`);
    await settle();
    expect(attributes(direct)).toEqual(OFF);
    expect(attributes(panel.querySelector("#nested"))).toEqual(OFF);
    expect(attributes(panel.querySelector("#notes"))).toEqual(OFF);

    setTextAutoCorrect(true);
    const later = add(`<input id="later">`);
    await settle();
    expect(attributes(later.querySelector("#later"))).toEqual(AUTHORED);
  });

  it("stamps a field that takes focus before the observer saw it", () => {
    setTextAutoCorrect(false);
    // Appended and focused in the same task, before the observer's callback.
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    expect(attributes(field)).toEqual(OFF);
  });

  it("restores exactly what each field had when turned back on", () => {
    const host = add(`
      <input id="plain">
      <input id="authored" autocorrect="on" autocapitalize="words" spellcheck="true">
      <input id="partial" spellcheck="false" autocorrect="off">
      <input id="already" autocorrect="off" autocapitalize="off" spellcheck="false">`);
    setTextAutoCorrect(false);
    expect(attributes(host.querySelector("#authored"))).toEqual(OFF);
    setTextAutoCorrect(true);
    expect(attributes(host.querySelector("#plain"))).toEqual(AUTHORED);
    expect(attributes(host.querySelector("#authored"))).toEqual({ autocorrect: "on", autocapitalize: "words", spellcheck: "true" });
    expect(attributes(host.querySelector("#partial"))).toEqual({ autocorrect: "off", autocapitalize: null, spellcheck: "false" });
    expect(attributes(host.querySelector("#already"))).toEqual(OFF);
    expect(host.querySelector("[data-auto-correct-off]")).toBeNull();

    // A field already off is never marked, so it stays off through on and off.
    setTextAutoCorrect(false);
    expect(host.querySelector("#already")?.hasAttribute("data-auto-correct-off")).toBe(false);
  });

  it("keeps a value a field set itself after the stamp", () => {
    const host = add(`<input id="field">`);
    const field = host.querySelector("#field")!;
    setTextAutoCorrect(false);
    field.setAttribute("spellcheck", "true");
    setTextAutoCorrect(true);
    expect(attributes(field)).toEqual({ autocorrect: null, autocapitalize: null, spellcheck: "true" });
  });
});
