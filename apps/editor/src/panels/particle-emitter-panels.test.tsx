import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentEditStack, SetAssetDocumentCommand } from "@haptic/edit";
import { UNITS_PER_METRE } from "@haptic/core";
import {
  createDefaultParticleEmitterPayload,
  normalizeParticleEmitterPayload,
  type ParticleEmitterPayload,
} from "@haptic/assets";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { ParticleEmitterEditor, ParticleEmitterPreview } from "./particle-emitter-panels";

if (typeof window !== "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
}

vi.mock("../context/play-context", () => ({ useOptionalPlay: () => null }));
vi.mock("../context/document-context", async () => {
  const documents = {
    assetRegistry: {
      list: () => [
        {
          header: { guid: "mat-surface", name: "Rock", type: "Material", payload: { domain: "surface" } },
          path: "assets/Rock.material.hasset",
        },
        {
          header: { guid: "mat-particle", name: "SparksMat", type: "Material", payload: { domain: "particle" } },
          path: "assets/SparksMat.material.hasset",
        },
      ],
    },
    openDocuments: [],
  };
  return (await import("../testing/document-context-mock")).documentContextMock(() => documents);
});

afterEach(() => {
  cleanup();
});

type Doc = Record<string, unknown>;

/** Details over a real undo stack; `endGesture` stands in for the editor's gesture boundaries. */
function renderWithHistory(initial: ParticleEmitterPayload) {
  const stack = new DocumentEditStack<Doc>({ maxEntries: 50, maxBytes: 1_000_000 });
  let current = initial as unknown as Doc;
  function History() {
    const [doc, setDoc] = useState(current);
    current = doc;
    return (
      <ParticleEmitterEditor
        payload={doc}
        onChange={(next, mergeKey) => {
          current = stack.apply(doc, new SetAssetDocumentCommand(doc, next, mergeKey)).doc;
          setDoc(current);
        }}
      />
    );
  }
  render(<History />);
  return {
    stack,
    read: () => normalizeParticleEmitterPayload(current),
    undo: () => {
      current = stack.undo(current)!.doc;
    },
  };
}

function type(testId: string, value: string) {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

describe("ParticleEmitterEditor", () => {
  it("records one undo entry per gesture on a field", () => {
    const history = renderWithHistory(createDefaultParticleEmitterPayload());
    type("property-lifetime-min", "0.5");
    type("property-lifetime-min", "0.6");
    history.stack.endGesture();
    type("property-lifetime-min", "0.7");
    expect(history.read().initialize.lifetime).toEqual({ mode: "range", min: 0.7, max: 1.2 });
    expect(history.stack.undoDepth).toBe(2);
    history.undo();
    expect(history.read().initialize.lifetime).toEqual({ mode: "range", min: 0.6, max: 1.2 });
    history.undo();
    expect(history.read().initialize.lifetime).toEqual({ mode: "range", min: 0.8, max: 1.2 });
  });

  it("switches a value mode in one step and keeps the look", () => {
    const history = renderWithHistory(createDefaultParticleEmitterPayload());
    fireEvent.click(screen.getByRole("button", { name: "Lifetime Value Mode, Random Range" }));
    fireEvent.click(screen.getByTestId("value-mode-lifetime-constant"));
    expect(history.read().initialize.lifetime).toEqual({ mode: "constant", value: 1 });
    expect((screen.getByTestId("property-lifetime") as HTMLInputElement).value).toBe("1 s");
    expect(screen.queryByTestId("property-lifetime-min")).toBeNull();
    expect(history.stack.undoDepth).toBe(1);
  });

  it("offers Curve on Speed, plotted from Birth to Death, and not on Scale or Start Rotation", () => {
    const payload = createDefaultParticleEmitterPayload();
    payload.initialize.scale.enabled = true;
    payload.initialize.rotation.enabled = true;
    const history = renderWithHistory(payload);
    fireEvent.click(screen.getByRole("button", { name: "Speed Value Mode, Random Range" }));
    fireEvent.click(screen.getByTestId("value-mode-speed-curve"));
    expect(history.read().initialize.speed).toEqual({ mode: "curve", keys: [{ t: 0, value: UNITS_PER_METRE }, { t: 1, value: 2 * UNITS_PER_METRE }] });
    fireEvent.click(screen.getByTestId("property-speed-toggle"));
    expect(screen.getByText("Birth")).toBeTruthy();
    expect(screen.getByText("Death")).toBeTruthy();
    for (const [label, id] of [["Scale X", "scaleX"], ["Scale Y", "scaleY"], ["Start Rotation", "startRotation"]] as const) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label} Value Mode`) }));
      expect(screen.getByTestId(`value-mode-${id}-range`)).toBeTruthy();
      expect(screen.queryByTestId(`value-mode-${id}-curve`)).toBeNull();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    }
  });

  it("gives a Dynamic Parameter a number, a range each particle picks from, or a curve over its life, once the module is on", () => {
    const history = renderWithHistory(createDefaultParticleEmitterPayload());
    fireEvent.click(screen.getByRole("switch", { name: "Dynamic Parameters Enabled" }));
    type("property-param1", "-2.5");
    fireEvent.click(screen.getByRole("button", { name: "Param 2 Value Mode, Constant" }));
    expect(screen.getByTestId("value-mode-param2-curve")).toBeTruthy();
    fireEvent.click(screen.getByTestId("value-mode-param2-range"));
    type("property-param2-max", "4");
    expect(history.read().overLife.dynamicParameters).toEqual({
      enabled: true, param1: { mode: "constant", value: -2.5 }, param2: { mode: "range", min: 1, max: 4 },
      param3: { mode: "constant", value: 1 }, param4: { mode: "constant", value: 1 },
    });
  });

  it("scrubs Gravity by a centimetre per second squared per pixel", () => {
    const payload = createDefaultParticleEmitterPayload();
    payload.forces.gravity = { ...payload.forces.gravity, enabled: true, acceleration: [0, -981, 0] };
    const history = renderWithHistory(payload);
    const handle = screen.getByTestId("property-gravity-y-scrub");
    act(() => dispatchPointerEvent(handle, "pointerdown", { clientX: 0 }));
    act(() => dispatchPointerEvent(handle, "pointermove", { clientX: -5 }));
    expect(history.read().forces.gravity.acceleration).toEqual([0, -986, 0]);
  });

  it("falls down the world until Local Gravity is switched on beside Acceleration", () => {
    const payload = createDefaultParticleEmitterPayload();
    payload.forces.gravity.enabled = true;
    const history = renderWithHistory(payload);
    expect(history.read().forces.gravity.local).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Local Gravity" }));
    expect(history.read().forces.gravity.local).toBe(true);
  });

  it("keeps burst entries while the Bursts module is off", () => {
    const initial = createDefaultParticleEmitterPayload();
    initial.spawn.bursts = {
      enabled: true,
      entries: [
        { time: 0, count: 12, cycles: 1, interval: 0.5 },
        { time: 1, count: 30, cycles: 2, interval: 0.25 },
      ],
    };
    const history = renderWithHistory(initial);
    const toggle = () => fireEvent.click(screen.getByRole("switch", { name: "Bursts Enabled" }));
    toggle();
    expect(history.read().spawn.bursts.enabled).toBe(false);
    expect(screen.queryByTestId("module-card-bursts-body")).toBeNull();
    toggle();
    expect(history.read().spawn.bursts).toEqual(initial.spawn.bursts);
    expect((screen.getByTestId("property-burst-1-count") as HTMLInputElement).value).toBe("30");
  });

  it("keeps the fields two shapes share when the shape changes", async () => {
    const initial = createDefaultParticleEmitterPayload();
    initial.shape = {
      kind: "sphere",
      radius: 2,
      radiusRange: 0.25,
      direction: { mode: "radial", randomizer: 0.5 },
    };
    const history = renderWithHistory(initial);
    fireEvent.click(screen.getByTestId("property-shape"));
    const cone = await screen.findByRole("option", { name: "Cone" });
    fireEvent.pointerDown(cone);
    fireEvent.click(cone);
    await waitFor(() => expect(history.read().shape.kind).toBe("cone"));
    expect(history.read().shape).toMatchObject({
      kind: "cone",
      radius: 2,
      radiusRange: 0.25,
      direction: { mode: "radial", randomizer: 0.5 },
    });
  });

  it("shows No Material on the collapsed Emitter card and picks a particle Material", async () => {
    const history = renderWithHistory(createDefaultParticleEmitterPayload());
    fireEvent.click(screen.getByTestId("module-card-emitter-toggle"));
    expect(screen.getByTestId("module-card-emitter-summary").textContent).toBe("No Material");
    fireEvent.click(screen.getByTestId("module-card-emitter-toggle"));
    fireEvent.click(screen.getByTestId("property-material"));
    await waitFor(() => expect(screen.getByTestId("search-item-mat-particle")).toBeTruthy());
    expect(screen.queryByTestId("search-item-mat-surface")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-mat-particle"));
    expect(history.read().render.materialGuid).toBe("mat-particle");
  });

  it("keeps a document's closed cards for the project session and nothing longer", () => {
    const payload = createDefaultParticleEmitterPayload() as unknown as Doc;
    const sparks = "particle-emitter:assets/Sparks.emitter.hasset";
    const smoke = "particle-emitter:assets/Smoke.emitter.hasset";
    const session = (documentKey: string | null) => (
      <EditorSessionStateProvider>
        {documentKey ? (
          <ParticleEmitterEditor
            key={documentKey}
            documentKey={documentKey}
            payload={payload}
            onChange={() => {}}
          />
        ) : null}
      </EditorSessionStateProvider>
    );
    const emitterOpen = () => screen.queryByTestId("module-card-emitter-body") !== null;

    const { rerender, unmount } = render(session(sparks));
    fireEvent.click(screen.getByTestId("module-card-emitter-toggle"));
    expect(emitterOpen()).toBe(false);

    rerender(session(null));
    rerender(session(sparks));
    expect(emitterOpen()).toBe(false);
    rerender(session(smoke));
    expect(emitterOpen()).toBe(true);

    unmount();
    render(session(sparks));
    expect(emitterOpen()).toBe(true);
  });

  it("binds a field to a parameter, marks the field, and resizes the default when the target changes type", async () => {
    const history = renderWithHistory(createDefaultParticleEmitterPayload());
    expect(screen.queryByTestId("particle-bound-rate")).toBeNull();
    fireEvent.click(screen.getByTestId("particle-emitter-bindings-add"));
    expect(history.read().bindings).toEqual([{ target: "spawn.rateScale", parameterName: "Intensity", defaultValue: [1] }]);
    expect(screen.getByTestId("particle-bound-rate").textContent).toBe("Bound to Intensity");

    const name = screen.getByTestId("property-binding-spawn.rateScale-name");
    fireEvent.change(name, { target: { value: "  Heat " } });
    fireEvent.blur(name);
    expect(history.read().bindings[0]!.parameterName).toBe("Heat");
    expect(screen.getByTestId("particle-bound-rate").textContent).toBe("Bound to Heat");

    // A second binding takes the next free target and the freed default name; a used target is not offered twice.
    fireEvent.click(screen.getByTestId("particle-emitter-bindings-add"));
    expect(history.read().bindings.map((binding) => binding.target)).toEqual(["spawn.rateScale", "spawn.burstScale"]);
    fireEvent.click(screen.getByTestId("property-binding-spawn.burstScale-target"));
    const used = await screen.findByRole("option", { name: "Spawn Rate Scale" });
    expect(used.getAttribute("aria-disabled") ?? used.getAttribute("data-disabled")).toBeTruthy();
    const tint = await screen.findByRole("option", { name: "Color Tint" });
    fireEvent.pointerDown(tint);
    fireEvent.click(tint);
    await waitFor(() => expect(history.read().bindings[1]).toEqual({ target: "init.colorTint", parameterName: "Intensity",
      defaultValue: [1, 1, 1, 1] }));

    fireEvent.click(screen.getByTestId("particle-emitter-bindings-0-remove"));
    expect(history.read().bindings.map((binding) => binding.target)).toEqual(["init.colorTint"]);
    expect(screen.queryByTestId("particle-bound-rate")).toBeNull();
  });

  it("keeps both bindings when a rename or a new target would give one name two types", async () => {
    const history = renderWithHistory(normalizeParticleEmitterPayload({
      ...createDefaultParticleEmitterPayload(),
      bindings: [
        { target: "spawn.rateScale", parameterName: "Intensity", defaultValue: [2] },
        { target: "init.colorTint", parameterName: "Glow", defaultValue: [1, 0, 0, 1] },
        { target: "init.sizeScale", parameterName: "Intensity", defaultValue: [3] },
      ],
    }));
    const rename = (target: string, text: string) => {
      const name = screen.getByTestId(`property-binding-${target}-name`);
      fireEvent.change(name, { target: { value: text } });
      fireEvent.blur(name);
    };
    const names = () => history.read().bindings.map((binding) => [binding.target, binding.parameterName]);

    // A Color cannot take a Float's name.
    rename("init.colorTint", "Intensity");
    expect(names()).toEqual([["spawn.rateScale", "Intensity"], ["init.colorTint", "Intensity_1"], ["init.sizeScale", "Intensity"]]);
    expect(history.read().bindings[1]!.defaultValue).toEqual([1, 0, 0, 1]);

    // Neither can a Float whose target becomes a Vector3, while another Float keeps the name.
    fireEvent.click(screen.getByTestId("property-binding-init.sizeScale-target"));
    const gravity = await screen.findByRole("option", { name: "Gravity" });
    fireEvent.pointerDown(gravity);
    fireEvent.click(gravity);
    await waitFor(() => expect(names()).toEqual([
      ["spawn.rateScale", "Intensity"], ["init.colorTint", "Intensity_1"], ["forces.gravity", "Intensity_2"],
    ]));
  });

  it("opens a P17-shaped document with the new module defaults", () => {
    renderWithHistory({
      textureGuid: "tex-1",
      emitRate: 45,
      minSize: 0.1,
      maxSize: 0.5,
      blendMode: "standard",
    } as unknown as ParticleEmitterPayload);
    expect((screen.getByTestId("property-rate") as HTMLInputElement).value).toBe("20/s");
    expect(screen.getByTestId("property-blendMode").textContent).toContain("Additive");
    expect(screen.queryByTestId("property-texture")).toBeNull();
  });
});

describe("ParticleEmitterPreview", () => {
  it("offers Pick Material when the emitter has none", async () => {
    const onChange = vi.fn();
    render(
      <ParticleEmitterPreview
        payload={createDefaultParticleEmitterPayload() as unknown as Doc}
        onChange={onChange}
      />,
    );
    expect(screen.getByText("No Material")).toBeTruthy();
    expect(screen.queryByTestId("particle-emitter-preview-canvas")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pick Material" }));
    await waitFor(() => expect(screen.getByTestId("search-item-mat-particle")).toBeTruthy());
    expect(screen.queryByTestId("search-item-mat-surface")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-mat-particle"));
    expect(
      normalizeParticleEmitterPayload(onChange.mock.calls.at(-1)![0]).render.materialGuid,
    ).toBe("mat-particle");
  });
});
