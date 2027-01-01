import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedComponent, type UIControl2DProperties } from "@haptic/core";
import { isPlayEngineCommandType, type CommandMessage, type ControlMessage } from "@haptic/bridge";
import { Actor, ActorComponent } from "@haptic/object-model";
import { UIControls2DRuntime } from "./ui-controls2d-runtime";
import { createInProcessRuntime } from "./driver";
import { variablesAtRelease } from "./testing/released-variables";

function fixture() {
  const actors: Actor[] = [], events: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  const updates: Array<{ id: string; properties: UIControl2DProperties }> = [];
  const runtime = new UIControls2DRuntime({ actors: () => actors, canRun: () => true,
    event: (component, name, args) => events.push({ id: component.guid, name, args }),
    update: (component, properties) => updates.push({ id: component.guid, properties }),
    expand: (component, expanded) => events.push({ id: component.guid, name: "expand", args: { expanded } }),
    edit: (component) => events.push({ id: component.guid, name: "edit", args: {} }),
  });
  const add = (classId: string, variables: Record<string, unknown> = {}, layerId: string | null = "layer") => {
    const actor = new Actor({ guid: `actor-${actors.length}`, classId: "SceneLayerActor", sceneLayerId: layerId });
    const component = new ActorComponent({ guid: `control-${actors.length}`, classId, variables });
    actor.attachComponent(component); actors.push(actor); runtime.payload(component);
    return component;
  };
  const input = (component: ActorComponent, values: Partial<Extract<ControlMessage, { type: "sceneLayerControl" }>>) => runtime.input(component, {
    type: "sceneLayerControl", layerId: component.owner!.sceneLayerId!, actorGuid: component.owner!.guid,
    componentId: component.guid, action: "change", ...values,
  });
  return { runtime, add, input, events, updates };
}

describe("SceneLayer control state", () => {
  it("clamps and snaps proposed numeric values and publishes sorted ranges with graph-readable state", () => {
    const f = fixture(), slider = f.add("2DSliderComponent", { min: 0, max: 10, step: 2 }), range = f.add("2DRangeSliderComponent", { min: 0, max: 10, step: 1 });
    f.input(slider, { value: 7.1 });
    expect(slider.getVariable("value")).toBe(8);
    f.input(slider, { value: 99 });
    f.input(slider, { value: 99, action: "commit" });
    f.input(slider, { value: Number.NaN });
    f.input(range, { value: 9.7, secondaryValue: 2.2 });
    expect([range.getVariable("lowerValue"), range.getVariable("upperValue")]).toEqual([2, 10]);
    expect(f.events).toEqual([
      { id: slider.guid, name: "onUIValueChanged", args: { value: 8 } },
      { id: slider.guid, name: "onUIValueChanged", args: { value: 10 } },
      { id: range.guid, name: "onUIRangeChanged", args: { lowerValue: 2, upperValue: 10 } },
    ]);
    expect(f.updates.at(-1)?.properties).toMatchObject({ lowerValue: 2, upperValue: 10 });
  });

  it("stops a range's value a graph sets past the other one there, as a drag does, and leaves the other alone", () => {
    const f = fixture();
    const range = f.add("2DRangeSliderComponent", { min: 0, max: 10, step: 1, lowerValue: 2, upperValue: 5 });
    f.runtime.payload(range);
    const set = (key: string, value: number) => { range.setVariable(key, value); f.runtime.refresh(range); return [range.getVariable("lowerValue"), range.getVariable("upperValue")]; };
    expect(set("lowerValue", 9)).toEqual([5, 5]);
    expect(set("lowerValue", 3)).toEqual([3, 5]);
    expect(set("upperValue", 1)).toEqual([3, 3]);
    expect(set("upperValue", 8)).toEqual([3, 8]);
    // Set Range gives both, which it sorts.
    f.runtime.invoke(range, "setUIControlRange", { lowerValue: 7, upperValue: 4 });
    expect([range.getVariable("lowerValue"), range.getVariable("upperValue")]).toEqual([4, 7]);
  });

  it("increments from a partial last step to the whole step before it", () => {
    const f = fixture(), slider = f.add("2DSliderComponent", { min: 0, max: 100, step: 30, value: 100 });
    f.runtime.invoke(slider, "incrementUIControl", { delta: -1 });
    expect(slider.getVariable("value")).toBe(90);
    f.runtime.adjust(slider, "right");
    f.runtime.adjust(slider, "left");
    expect(slider.getVariable("value")).toBe(90);
  });

  it("shows the selection a handler makes while another Radio Button is being selected, not the one it replaced", () => {
    const f = fixture(), first = f.add("2DRadioButtonComponent", { checked: true }), second = f.add("2DRadioButtonComponent");
    const heard: Array<[string, unknown]> = [];
    const push = f.events.push.bind(f.events);
    f.events.push = (event) => {
      heard.push([event.id, event.args.checked]);
      if (event.id === first.guid && event.args.checked === false) f.runtime.invoke(first, "setUIControlChecked", { checked: true });
      return push(event);
    };
    f.runtime.invoke(second, "setUIControlChecked", { checked: true });
    expect([first.getVariable("checked"), second.getVariable("checked")]).toEqual([true, false]);
    const shown = (id: string) => f.updates.filter((update) => update.id === id).at(-1)?.properties.checked;
    expect([shown(first.guid), shown(second.guid)]).toEqual([true, false]);
    expect(heard.at(-1)).toEqual([first.guid, true]);
  });

  it("runs a handler once for a click whose value the handler replaces, though the view says the value again as it ends", () => {
    const f = fixture(), box = f.add("2DCheckboxComponent"), first = f.add("2DRadioButtonComponent"), second = f.add("2DRadioButtonComponent", { checked: true });
    const slider = f.add("2DSliderComponent", { min: 0, max: 10, step: 1 }), text = f.add("2DTextInputComponent");
    const push = f.events.push.bind(f.events);
    f.events.push = (event) => {
      push(event);
      if (event.id === box.guid && event.args.checked === true) f.runtime.invoke(box, "setUIControlChecked", { checked: false });
      if (event.id === first.guid && event.args.checked === true) f.runtime.invoke(second, "setUIControlChecked", { checked: true });
      if (event.id === slider.guid && Number(event.args.value) > 5) f.runtime.invoke(slider, "setUIControlValue", { value: 5 });
      if (event.id === text.guid && event.name === "onUITextChanged") f.runtime.invoke(text, "setUIControlText", { text: String(event.args.text).toUpperCase() });
      return f.events.length;
    };
    const player = (component: ActorComponent, value: string | number | boolean) => {
      const from = f.events.length;
      f.input(component, { value });
      f.input(component, { value, action: "commit" });
      return f.events.slice(from).map((event) => Object.values(event.args)[0]);
    };
    expect([player(box, true), player(box, true)]).toEqual([[true, false], [true, false]]);
    expect(player(first, true)).toEqual([false, true, false, true]);
    expect([first.getVariable("checked"), second.getVariable("checked")]).toEqual([false, true]);
    expect(player(slider, 8)).toEqual([8, 5]);
    // Confirming a text still submits it, as the handler left it.
    expect(player(text, "ab")).toEqual(["ab", "AB", "AB"]);
    // A value the view only confirms is taken as before.
    f.input(slider, { value: 2, action: "commit" });
    expect(slider.getVariable("value")).toBe(2);
  });

  it("keeps radio selections exclusive within a group and layer while preserving other groups", () => {
    const f = fixture(), first = f.add("2DRadioButtonComponent", { group: "difficulty", checked: true });
    const second = f.add("2DRadioButtonComponent", { group: "difficulty" });
    const otherGroup = f.add("2DRadioButtonComponent", { group: "theme", checked: true });
    const otherLayer = f.add("2DRadioButtonComponent", { group: "difficulty", checked: true }, "other-layer");
    f.runtime.activate(second);
    f.runtime.activate(second);
    expect([first, second, otherGroup, otherLayer].map((component) => component.getVariable("checked"))).toEqual([false, true, true, true]);
    expect(f.events).toEqual([
      { id: first.guid, name: "onUICheckedChanged", args: { checked: false } },
      { id: second.guid, name: "onUICheckedChanged", args: { checked: true } },
    ]);
  });

  it("increments a spinner by its authored step and renormalizes live values after bounds change", () => {
    const f = fixture(), spinner = f.add("2DNumericInputComponent", { min: -1, max: 1, step: 0.25, value: 0.5 });
    expect(f.runtime.invoke(spinner, "incrementUIControl", { delta: 1 })).toBe(true);
    expect(spinner.getVariable("value")).toBe(0.75);
    expect(f.runtime.invoke(spinner, "incrementUIControl", { delta: -2 })).toBe(true);
    expect(spinner.getVariable("value")).toBe(0.25);
    spinner.setVariable("max", 0); f.runtime.refresh(spinner);
    expect(spinner.getVariable("value")).toBe(0);
    expect(f.events.map((event) => event.args.value)).toEqual([0.75, 0.25, 0]);
  });

  it("keeps a range as a graph sets it, Minimum before Maximum, and works in the range between the two", () => {
    const f = fixture(), slider = f.add("2DSliderComponent", { value: 0.5, step: 0 }), range = f.add("2DRangeSliderComponent", { step: 0 });
    const read = (component: ActorComponent, ...names: string[]) => names.map((name) => component.getVariable(name));
    for (const component of [slider, range]) { component.setVariable("min", 100); f.runtime.refresh(component); }
    // Between the two writes the range is 1 to 100, which a value set now is held to.
    expect(read(slider, "min", "max", "value")).toEqual([100, 1, 1]);
    expect(f.updates.find((update) => update.id === slider.guid)?.properties).toMatchObject({ min: 1, max: 100, value: 1 });
    for (const component of [slider, range]) { component.setVariable("max", 200); f.runtime.refresh(component); }
    expect(read(slider, "min", "max", "value")).toEqual([100, 200, 100]);
    expect(read(range, "min", "max", "lowerValue", "upperValue")).toEqual([100, 200, 100, 100]);
    f.input(slider, { value: 150 });
    expect(read(slider, "min", "max", "value")).toEqual([100, 200, 150]);
  });

  it("edits Unicode text, submits normalized text, and clamps selection when options change", () => {
    const f = fixture(), text = f.add("2DTextInputComponent", { maxLength: 3 }), dropdown = f.add("2DDropdownComponent", { options: ["Low", "High"] });
    f.input(text, { value: "😀\nABCD" });
    f.input(text, { value: "😀\nABCD", action: "commit" });
    expect(text.getVariable("text")).toBe("😀 A");
    expect(f.events).toEqual([
      { id: text.guid, name: "onUITextChanged", args: { text: "😀 A" } },
      { id: text.guid, name: "onUITextSubmitted", args: { text: "😀 A" } },
    ]);
    f.input(dropdown, { value: 50 });
    expect(dropdown.getVariable("selectedIndex")).toBe(1);
    dropdown.setVariable("options", []); f.runtime.refresh(dropdown);
    expect(dropdown.getVariable("selectedIndex")).toBe(-1);
    expect(f.events.slice(-2)).toEqual([
      { id: dropdown.guid, name: "onUISelectionChanged", args: { index: 1, value: "High" } },
      { id: dropdown.guid, name: "onUISelectionChanged", args: { index: -1, value: "" } },
    ]);
  });

  it("sends a control again from a graph function only when its normalized state changes", () => {
    const f = fixture();
    const slider = f.add("2DSliderComponent", { min: 0, max: 10, step: 2 }), range = f.add("2DRangeSliderComponent", { min: 0, max: 10, step: 1 });
    const text = f.add("2DTextInputComponent", { maxLength: 3 }), dropdown = f.add("2DDropdownComponent", { options: ["Low", "High"] });
    const box = f.add("2DCheckboxComponent"), radio = f.add("2DRadioButtonComponent", { group: "choice" });
    // Each pair normalizes to one state: the first sends it with its event, the second is still accepted.
    for (const [component, name, first, second] of [
      [slider, "setUIControlValue", { value: 7.1 }, { value: 8.4 }],
      [range, "setUIControlRange", { lowerValue: 2, upperValue: 9 }, { lowerValue: 9.2, upperValue: 1.9 }],
      [text, "setUIControlText", { text: "abcd" }, { text: "abc" }],
      [dropdown, "setUIControlSelectedIndex", { index: 1 }, { index: 50 }],
      [box, "setUIControlChecked", { checked: true }, { checked: true }],
      [radio, "setUIControlChecked", { checked: true }, { checked: true }],
    ] as const) {
      const updates = f.updates.length, events = f.events.length;
      expect(f.runtime.invoke(component, name, first)).toBe(true);
      expect([f.updates.length - updates, f.events.length - events]).toEqual([1, 1]);
      expect(f.runtime.invoke(component, name, second)).toBe(true);
      expect([f.updates.length - updates, f.events.length - events]).toEqual([1, 1]);
    }
    expect(f.runtime.invoke(slider, "setUIControlValue", { value: 4 })).toBe(true);
    expect(f.updates.at(-1)).toMatchObject({ id: slider.guid, properties: { value: 4 } });
    expect(f.events.at(-1)).toEqual({ id: slider.guid, name: "onUIValueChanged", args: { value: 4 } });
  });

  it("sends a graph's unchanged value when the control was not yet shown or another variable was written past it", () => {
    const f = fixture(), actor = new Actor({ guid: "fresh", classId: "SceneLayerActor", sceneLayerId: "layer" });
    const fresh = new ActorComponent({ guid: "fresh-slider", classId: "2DSliderComponent", variables: { value: 0.5 } });
    actor.attachComponent(fresh);
    expect(f.runtime.invoke(fresh, "setUIControlValue", { value: 0.5 })).toBe(true);
    expect(f.updates.map((update) => update.id)).toEqual(["fresh-slider"]);
    fresh.setVariable("width", 90);
    expect(f.runtime.invoke(fresh, "setUIControlValue", { value: 0.5 })).toBe(true);
    expect(f.updates.at(-1)?.properties).toMatchObject({ value: 0.5, width: 90 });
    expect(f.updates).toHaveLength(2);
  });

  it("answers input that changes nothing, since the view already shows what it proposed", () => {
    const f = fixture(), slider = f.add("2DSliderComponent", { min: 0, max: 10, step: 2 }), text = f.add("2DTextInputComponent", { inputType: "integer", text: "12" });
    f.input(slider, { value: 0.4 });
    expect(f.updates.at(-1)).toMatchObject({ id: slider.guid, properties: { value: 0 } });
    f.input(text, { value: "12a" });
    expect(f.updates.at(-1)).toMatchObject({ id: text.guid, properties: { text: "12" } });
    expect(f.updates).toHaveLength(2);
    expect(f.events).toEqual([]);
  });

  it("filters typed and graph-set text by the Input Type, and refilters when the type changes", () => {
    const f = fixture(), field = f.add("2DTextInputComponent", { inputType: "integer" });
    f.input(field, { value: "a1-2b3" });
    expect(field.getVariable("text")).toBe("123");
    expect(f.events.at(-1)).toEqual({ id: field.guid, name: "onUITextChanged", args: { text: "123" } });
    expect(f.runtime.invoke(field, "setUIControlText", { text: "-4.5x" })).toBe(true);
    expect(field.getVariable("text")).toBe("-45");
    // A Number keeps the point the Integer dropped from new text; a Password keeps everything and publishes the real text.
    field.setVariable("inputType", "number"); f.runtime.refresh(field);
    expect(f.runtime.invoke(field, "setUIControlText", { text: "-4.5x" })).toBe(true);
    expect(field.getVariable("text")).toBe("-4.5");
    field.setVariable("inputType", "password"); f.runtime.refresh(field);
    f.input(field, { value: "s3 cret" });
    expect(f.updates.at(-1)?.properties).toMatchObject({ text: "s3 cret", inputType: "password" });
  });

  it("publishes option and tint arrays that a script editing the variables in place cannot change afterwards", () => {
    const f = fixture(), dropdown = f.add("2DDropdownComponent", { options: ["Low", "High"] });
    dropdown.setVariable("selectedIndex", 1); f.runtime.refresh(dropdown);
    const sent = f.updates.at(-1)!.properties;
    (dropdown.getVariable("options") as string[]).push("Max");
    (dropdown.getVariable("tint") as number[])[0] = 0;
    expect(sent.options).toEqual(["Low", "High"]);
    expect(sent.tint[0]).toBe(1);
  });

  it("ignores disabled, read-only, hidden, destroyed, and world-scene input while allowing authored meter updates", () => {
    const f = fixture();
    const disabled = f.add("2DCheckboxComponent", { enabled: false });
    const readOnly = f.add("2DCheckboxComponent", { readOnly: true });
    const hidden = f.add("2DCheckboxComponent"); hidden.owner!.setVariable("visible", false); // What its layout writes for a Hidden or Collapsed actor.
    const destroyed = f.add("2DCheckboxComponent"); destroyed.destroyed = true;
    const world = f.add("2DCheckboxComponent", {}, null);
    for (const component of [disabled, readOnly, hidden, destroyed, world]) f.input(component, { value: true });
    expect(f.events).toEqual([]);
    const meter = f.add("2DProgressBarComponent", { max: 100 });
    f.input(meter, { value: 50 });
    expect(meter.getVariable("value")).toBe(0);
    expect(f.runtime.invoke(meter, "setUIControlValue", { value: 120 })).toBe(true);
    expect(meter.getVariable("value")).toBe(100);
    expect(f.runtime.invoke(disabled, "setUIControlChecked", { checked: true })).toBe(true);
    expect(disabled.getVariable("checked")).toBe(true);
    expect(f.runtime.invoke(world, "setUIControlChecked", { checked: true })).toBe(false);
  });
});

describe("SceneLayer control runtime integration", () => {
  it("routes Tab through authoritative mixed control/button candidates and acknowledges unchanged text focus", () => {
    const background = createDefaultSceneLayer();
    background.actors = [createActor("background", "Background", { classId: "SceneLayerActor", components: [
      { id: "background-input", classId: "2DTextInputComponent", properties: {} },
    ] })];
    const modal = createDefaultSceneLayer();
    modal.actors = [createActor("modal", "Modal", { classId: "SceneLayerActor", components: [
      { id: "button", classId: "2DButtonComponent", properties: {} },
      { id: "excluded", classId: "2DTextInputComponent", properties: { focusEnabled: false } },
      { id: "input", classId: "2DTextInputComponent", properties: {} },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { background, modal }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("background"); const top = runtime.createSceneLayer("modal", 1)!;
      const focused = () => runtime.getWorld().getActors().flatMap((actor) => actor.components).filter((component) => component.getVariable("focused") === true).map((component) => component.sourceId ?? component.guid);
      runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: top.guid, actorGuid: `${top.guid}:modal`, componentId: "button", event: "onPressStart" });
      expect(focused()).toEqual(["button"]);
      runtime.applySceneLayerFocusNavigate(false);
      expect(focused()).toEqual(["input"]);
      runtime.applySceneLayerFocusNavigate(false);
      expect(focused()).toEqual(["input"]);
      const acknowledgements = commands.filter((command) => command.type === "setUIControl2D" && command.editing === "select");
      expect(acknowledgements).toHaveLength(2);
      expect(acknowledgements.at(-1)).toMatchObject({ componentId: "input", focused: true });
      runtime.applySceneLayerFocusNavigate(true);
      expect(focused()).toEqual(["button"]);
      // A press focuses a control too; the view hears of one that may not take the focus: Focus Enabled off, or a layer above that has targets.
      // It also hears of one that has the focus already, as it asks only where it does not know.
      const press = (id: string) => {
        const component = runtime.getWorld().getActors().flatMap((actor) => actor.components).find((entry) => (entry.sourceId ?? entry.guid) === id)!;
        commands.length = 0;
        runtime.applySceneLayerControl({ type: "sceneLayerControl", layerId: component.owner!.sceneLayerId!, actorGuid: component.owner!.guid, componentId: id, action: "focus" });
        return commands.flatMap((command) => command.type === "setUIControl2D" ? [[command.componentId, command.focused, command.focusRefused]] : []);
      };
      expect(["excluded", "background-input", "input", "input"].map(press)).toEqual([
        [["excluded", undefined, true]], [["background-input", undefined, true]], [["input", true, undefined]], [["input", true, undefined]]]);
    } finally { runtime.stop(); }
  });

  it("starts and confirms the edit of a 2D Text Input from a script, and refuses fields a tap would not edit", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("form", "Form", { classId: "TypingRound", components: [
      { id: "answer", classId: "2DTextInputComponent", properties: {} },
      { id: "locked", classId: "2DTextInputComponent", properties: { readOnly: true } },
      { id: "off", classId: "2DTextInputComponent", properties: { enabled: false } },
      { id: "slider", classId: "2DSliderComponent", properties: {} },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { form: layer }, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{
        assetGuid: "typing-round", classId: "TypingRound", parentClassId: "SceneLayerActor", anchors: [],
        source: [
          "export function begin(ctx) { ctx.self.setVariable('began', ['answer', 'locked', 'off', 'slider'].map((id) =>",
          "  ctx.callComponentFunction(ctx.getComponentById(ctx.self, id), 'beginTextEditing', {}).success).join()); }",
          "export function end(ctx) { for (const id of ['locked', 'answer']) ctx.callComponentFunction(ctx.getComponentById(ctx.self, id), 'endTextEditing', {}); }",
          "export function onUITextSubmitted(ctx) { ctx.self.setVariable('submitted', ctx.args.text); }",
        ].join("\n"),
        entryPoints: [{ name: "begin", event: "Begin", isAsync: false }, { name: "end", event: "End", isAsync: false },
          { name: "onUITextSubmitted", event: "onUITextSubmitted", componentId: "answer", isAsync: false }],
      }]);
      runtime.realizePlayWorld();
      const live = runtime.createSceneLayer("form")!;
      runtime.start(); runtime.tick();
      const form = runtime.getWorld().findActor(`${live.guid}:form`)!;
      const answer = form.components.find((component) => (component.sourceId ?? component.guid) === "answer")!;
      const editing = () => commands.flatMap((command) => command.type === "setUIControl2D" && command.editing ? [[command.componentId, command.editing, command.focused]] : []);
      runtime.invokeScriptEvent("TypingRound", "End", form);
      // Only the view knows what it is editing: a tap edits a field that may not take the focus as well.
      const ended = [answer.guid, "end", undefined];
      expect(editing().at(-1)).toEqual(ended);
      commands.length = 0;
      runtime.invokeScriptEvent("TypingRound", "Begin", form);
      expect(form.getVariable("began")).toBe("true,false,false,false");
      expect(answer.getVariable("focused")).toBe(true);
      expect(editing()).toEqual([[answer.guid, "caret", true]]);
      // The host's editor reports what the player types, then the commit End Editing asked it for.
      const control = { type: "sceneLayerControl" as const, layerId: live.guid, actorGuid: form.guid, componentId: answer.guid };
      runtime.applySceneLayerControl({ ...control, action: "change", value: "cat" });
      runtime.invokeScriptEvent("TypingRound", "End", form);
      expect([editing()[0], editing().at(-1)]).toEqual([[answer.guid, "caret", true], ended]);
      runtime.applySceneLayerControl({ ...control, action: "commit", value: "cat" });
      expect([answer.getVariable("text"), form.getVariable("submitted"), answer.getVariable("focused")]).toEqual(["cat", "cat", true]);
    } finally { runtime.stop(); }
  });

  it("reconciles authored radio conflicts before visual assignment, including disabled selections and isolated groups", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("radios", "Radios", { classId: "SceneLayerActor", components: [
      { id: "first", classId: "2DRadioButtonComponent", properties: { checked: true, enabled: false, group: "choice" } },
      { id: "second", classId: "2DRadioButtonComponent", properties: { checked: true, group: "choice" } },
      { id: "other", classId: "2DRadioButtonComponent", properties: { checked: true, group: "theme" } },
    ] }), createActor("later", "Later", { classId: "SceneLayerActor", components: [
      { id: "later-radio", classId: "2DRadioButtonComponent", properties: { checked: true, group: "choice" } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { radios: layer }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("radios");
      const parts = commands.flatMap((command) => command.type === "assignMesh" && command.sceneLayerId ? command.parts ?? [] : []);
      expect(parts.map((part) => [part.componentId, part.uiControl?.properties.checked])).toEqual([
        ["first", true], ["second", false], ["other", true], ["later-radio", false],
      ]);
      expect(runtime.getWorld().getActors().filter((actor) => actor.sceneLayerId).flatMap((actor) => actor.components).map((component) => component.getVariable("checked"))).toEqual([true, false, true, false]);
      const anotherLayer = runtime.createSceneLayer("radios")!;
      expect(runtime.getWorld().getActors().filter((actor) => actor.sceneLayerId === anotherLayer.guid)
        .flatMap((actor) => actor.components).map((component) => component.getVariable("checked"))).toEqual([true, false, true, false]);
    } finally { runtime.stop(); }
  });

  it("routes graph setters and input to component-bound events without rebuilding visuals, and rejects stale layer input", async () => {
    const layer = createDefaultSceneLayer();
    const components: SerializedComponent[] = [
      { id: "slider", classId: "2DSliderComponent", properties: { min: 0, max: 10, step: 2, thumbMaterialGuid: "thumb" } },
      { id: "toggle", classId: "2DToggleComponent", properties: { focusInitial: true } },
    ];
    layer.actors = [createActor("controls", "Controls", { classId: "Controls", components })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { controls: layer }, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "controls-script", classId: "Controls", parentClassId: "SceneLayerActor", anchors: [],
        source: `
          export function Set(ctx) { const c = ctx.getComponentById(ctx.self, "slider"); const result = ctx.callComponentFunction(c, "setUIControlValue", { value: 7.1 }); ctx.$setVariable("success", result.success); ctx.$setVariable("readback", ctx.$getVariableFrom(c, "value")); ctx.$setVariable("defaults", [ctx.$getVariableFrom(c, "width"), ctx.$getVariableFrom(c, "enabled"), ctx.$getVariableFrom(c, "opacity")]); }
          export function Changed(ctx) { ctx.$setVariable("eventValue", ctx.args.value); ctx.$setVariable("changes", Number(ctx.$getVariable("changes") || 0) + 1); }
          export function Toggled(ctx) { ctx.$setVariable("eventChecked", ctx.args.checked); }
        `,
        entryPoints: [
          { name: "Set", event: "Set", isAsync: false },
          { name: "Changed", event: "onUIValueChanged", componentId: "slider", isAsync: false },
          { name: "Toggled", event: "onUICheckedChanged", componentId: "toggle", isAsync: false },
        ],
      }]);
      runtime.realizePlayWorld(); const liveLayer = runtime.createSceneLayer("controls")!; runtime.start();
      const actor = runtime.getWorld().findActor(`${liveLayer.guid}:controls`)!;
      const assignment = commands.find((command) => command.type === "assignMesh" && command.actorGuid === actor.guid);
      expect(assignment).toMatchObject({ type: "assignMesh", sceneLayerId: liveLayer.guid, hitTest: "block", parts: [
        { componentId: "slider", meshKind: "2dcontrol", uiControl: { classId: "2DSliderComponent", properties: { thumbMaterialGuid: "thumb" } } },
        { componentId: "toggle", meshKind: "2dcontrol" },
      ] });
      const assignments = commands.filter((command) => command.type === "assignMesh").length;
      runtime.invokeScriptEvent("Controls", "Set", actor);
      expect([actor.getVariable("success"), actor.getVariable("readback"), actor.getVariable("eventValue")]).toEqual([true, 8, 8]);
      expect(actor.getVariable("defaults")).toEqual([400, true, 1]);
      const input: Extract<ControlMessage, { type: "sceneLayerControl" }> = {
        type: "sceneLayerControl", layerId: liveLayer.guid, actorGuid: actor.guid, componentId: "slider", action: "change", value: 3,
      };
      runtime.applySceneLayerControl({ ...input, layerId: "unrelated" });
      expect(actor.getVariable("eventValue")).toBe(8);
      runtime.applySceneLayerControl(input);
      expect(actor.getVariable("eventValue")).toBe(4);
      expect(actor.getVariable("changes")).toBe(2);
      expect(commands.filter((command) => command.type === "assignMesh")).toHaveLength(assignments);
      expect(commands.filter((command) => command.type === "setUIControl2D").at(-1)).toMatchObject({ componentId: "slider", uiControl: { properties: { value: 4 } } });
      expect(isPlayEngineCommandType("setUIControl2D")).toBe(true);
      runtime.tick(); runtime.pushInput([
        { kind: "key", tick: 0, code: "Enter", phase: "down" },
        { kind: "key", tick: 0, code: "Enter", phase: "up" },
      ]); runtime.tick();
      expect(actor.getVariable("eventChecked")).toBe(true);
      expect(commands.some((command) => command.type === "setUIControl2D" && command.componentId === "toggle" && command.focused === true)).toBe(true);
      const released = variablesAtRelease(actor);
      runtime.removeSceneLayer(liveLayer.guid);
      runtime.applySceneLayerControl({ ...input, value: 10 });
      expect(released.get("eventValue")).toBe(4);
      // The stale input ran no handler: nothing wrote the released actor again.
      expect(actor.getVariable("eventValue")).toBeUndefined();
    } finally { runtime.stop(); }
  });

  it("answers a typed text by its serial, after what a graph made of it and also when the text is refused", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("form", "Form", { classId: "Form", components: [{ id: "field", classId: "2DTextInputComponent", properties: {} }] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { form: layer }, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "form-script", classId: "Form", parentClassId: "SceneLayerActor", anchors: [],
        source: `export function Typed(ctx) { ctx.callComponentFunction(ctx.getComponentById(ctx.self, "field"), "setUIControlText", { text: ctx.args.text.toUpperCase() }); }`,
        entryPoints: [{ name: "Typed", event: "onUITextChanged", componentId: "field", isAsync: false }],
      }]);
      runtime.realizePlayWorld(); const live = runtime.createSceneLayer("form")!; runtime.start();
      const actor = runtime.getWorld().findActor(`${live.guid}:form`)!;
      const type = (value: string, serial: number) => {
        commands.length = 0;
        runtime.applySceneLayerControl({ type: "sceneLayerControl", layerId: live.guid, actorGuid: actor.guid, componentId: "field", action: "change", value, serial });
        return commands.flatMap((command) => command.type === "setUIControl2D" ? [[command.uiControl.properties.text, command.answers]] : []);
      };
      const answers = type("ab", 1);
      expect(answers.at(-1)).toEqual(["AB", 1]);
      expect(answers.slice(0, -1).every(([, serial]) => serial === undefined)).toBe(true);
      actor.components[0]!.setVariable("readOnly", true);
      expect(type("abc", 2)).toEqual([["AB", 2]]);
    } finally { runtime.stop(); }
  });

  it("answers the blur of a control after the focus it had, and a slider's value after what a graph made of it", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("form", "Form", { classId: "Form", components: [{ id: "slider", classId: "2DSliderComponent", properties: { min: 0, max: 10, step: 1 } }] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { form: layer }, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "form-script", classId: "Form", parentClassId: "SceneLayerActor", anchors: [],
        source: `export function Moved(ctx) { if (ctx.args.value > 5) ctx.callComponentFunction(ctx.getComponentById(ctx.self, "slider"), "setUIControlValue", { value: 5 }); }
          export function Focus(ctx) { ctx.callComponentFunction(ctx.getComponentById(ctx.self, "slider"), "setFocusTarget", {}); }`,
        entryPoints: [{ name: "Moved", event: "onUIValueChanged", componentId: "slider", isAsync: false }, { name: "Focus", event: "Focus", isAsync: false }],
      }]);
      runtime.realizePlayWorld(); const live = runtime.createSceneLayer("form")!; runtime.start();
      const actor = runtime.getWorld().findActor(`${live.guid}:form`)!;
      const say = (message: Pick<Extract<ControlMessage, { type: "sceneLayerControl" }>, "action" | "value" | "serial" | "focusCount">) => {
        commands.length = 0;
        runtime.applySceneLayerControl({ type: "sceneLayerControl", layerId: live.guid, actorGuid: actor.guid, componentId: "slider", ...message });
        return commands.flatMap((command) => command.type === "setUIControl2D" ? [[command.uiControl.properties.value, command.focused, command.answers]] : []);
      };
      expect(say({ action: "focus" }).at(-1)).toEqual([0, true, undefined]);
      expect(say({ action: "change", value: 8, serial: 1 }).at(-1)).toEqual([5, undefined, 1]);
      expect(say({ action: "blur", serial: 2 })).toEqual([[5, false, undefined], [5, undefined, 2]]);
      // The game gives it the focus, of which the view has not heard as the player presses it and leaves it again: that is the focus the player left.
      runtime.invokeScriptEvent("Form", "Focus", actor);
      expect(actor.components[0]!.getVariable("focused")).toBe(true);
      say({ action: "focus" });
      expect(say({ action: "blur", serial: 3, focusCount: 1 })).toEqual([[5, false, undefined], [5, undefined, 3]]);
    } finally { runtime.stop(); }
  });

  it.each(["Scene Only", "a host that takes no input"])("answers all that a control waits for while %s refuses it, and lets nothing come of it", async (refuses) => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("form", "Form", { classId: "Form", components: [
      { id: "slider", classId: "2DSliderComponent", properties: { min: 0, max: 10, step: 1 } }, { id: "field", classId: "2DTextInputComponent", properties: { text: "was" } },
    ] })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: createDefaultScene(), sceneLayerLibrary: { form: layer }, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "form-script", classId: "Form", parentClassId: "SceneLayerActor", anchors: [],
        source: `export function Mode(ctx) { ctx.setInputMode("Scene Only"); }
          export function heard(ctx) { ctx.self.setVariable("heard", true); }`,
        entryPoints: [{ name: "Mode", event: "Mode", isAsync: false },
          ...["slider", "field"].flatMap((componentId) => ["onUIValueChanged", "onUITextChanged", "onUITextSubmitted", "onFocusEnter", "onFocusLeave", "onFocusActivate"]
            .map((event) => ({ name: "heard", event, componentId, isAsync: false })))],
      }]);
      runtime.realizePlayWorld(); const live = runtime.createSceneLayer("form")!; runtime.start(); runtime.tick();
      const actor = runtime.getWorld().findActor(`${live.guid}:form`)!;
      if (refuses === "Scene Only") { runtime.invokeScriptEvent("Form", "Mode", actor); runtime.tick(); }
      type Sent = Pick<Extract<ControlMessage, { type: "sceneLayerControl" }>, "componentId" | "action" | "value" | "serial">;
      const say = (message: Sent) => {
        commands.length = 0;
        runtime.applySceneLayerControl({ type: "sceneLayerControl", layerId: live.guid, actorGuid: actor.guid, ...message, ...(refuses === "Scene Only" ? {} : { refused: true as const }) });
        return commands.map((command) => {
          if (command.type !== "setUIControl2D") return command.type;
          const { value, text } = command.uiControl.properties;
          return [command.componentId === "field" ? text : value, command.answers, command.focused ?? command.focusRefused];
        });
      };
      expect([
        { componentId: "slider", action: "focus" }, { componentId: "slider", action: "change", value: 8, serial: 1 }, { componentId: "slider", action: "commit", value: 8, serial: 2 },
        { componentId: "slider", action: "activate" }, { componentId: "slider", action: "blur", serial: 3 },
        { componentId: "field", action: "change", value: "typed", serial: 4 }, { componentId: "field", action: "commit", value: "typed", serial: 5 },
      ].map((message) => say(message as Sent))).toEqual([
        [[0, undefined, true]], [[0, 1, undefined]], [[0, 2, undefined]], [], [[0, 3, undefined]], [["was", 4, undefined]], [["was", 5, undefined]]]);
      expect(actor.getVariable("heard")).toBeUndefined();
    } finally { runtime.stop(); }
  });
});
