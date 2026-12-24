import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setReducedMotion } from "@haptic/editor-kit";
import {
  LauncherTransitionProvider,
  useLauncherTransition,
} from "./launcher-transition";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("__HAPTIC_BUILD_LABEL__", "0.0.1 Development Build");
  // The boot intro index.html paints outside React for the first transition.
  document.body.insertAdjacentHTML(
    "afterbegin",
    '<div id="haptic-intro" class="haptic-loading" role="status"><span class="haptic-intro-status"></span></div>',
  );
  setReducedMotion(false);
});

afterEach(() => {
  cleanup();
  setReducedMotion(false);
  document.getElementById("haptic-intro")?.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderTransition(route = "home") {
  let controls!: ReturnType<typeof useLauncherTransition>;
  function RouteContent() {
    controls = useLauncherTransition();
    return <button>Route Action</button>;
  }
  const tree = (nextRoute: string) => (
    <LauncherTransitionProvider route={nextRoute}>
      <RouteContent />
    </LauncherTransitionProvider>
  );
  const view = render(tree(route));
  return {
    controls: () => controls,
    surface: () => screen.getByRole("button").parentElement!,
    setRoute: (nextRoute: string) => view.rerender(tree(nextRoute)),
  };
}

/** The project card's status line. */
function status() {
  return document.querySelector(".haptic-splash-status")?.textContent ?? null;
}

function advance(milliseconds: number) {
  act(() => vi.advanceTimersByTime(milliseconds));
}

function changeReducedMotion(value: boolean) {
  act(() => {
    // What the editor does when Reduce Motion or the device setting changes.
    setReducedMotion(value);
  });
}

/** Ends the boot intro, then shows the project-open card until it starts to fade. */
function openProjectUntilFade(launcher: ReturnType<typeof renderTransition>) {
  act(() => launcher.controls().ready("home"));
  advance(2600);
  act(() => launcher.controls().begin("Test Project"));
  launcher.setRoute("editor");
  act(() => launcher.controls().ready("editor"));
  act(() => launcher.controls().settle());
  advance(0);
  return screen.getByRole("status");
}

function finishTransition(element: Element, propertyName = "opacity") {
  // jsdom has no TransitionEvent constructor, so preserve the browser payload.
  fireEvent(
    element,
    Object.assign(new Event("transitionend", { bubbles: true }), {
      propertyName,
    }),
  );
}

describe("Launcher Transition", () => {
  it("asks for the editor's code once a project is being read, never at boot or while one is still being created", () => {
    const onOpening = vi.fn();
    let controls!: ReturnType<typeof useLauncherTransition>;
    function RouteContent() {
      controls = useLauncherTransition();
      return null;
    }
    render(<LauncherTransitionProvider route="home" onOpening={onOpening}><RouteContent /></LauncherTransitionProvider>);
    act(() => controls.ready("home"));
    advance(2600);
    act(() => controls.begin("New Project", "creating"));
    act(() => controls.setProgress(40));
    expect(onOpening).not.toHaveBeenCalled();
    act(() => controls.setPhase("opening"));
    expect(onOpening).toHaveBeenCalledTimes(1);

    act(() => controls.settle());
    act(() => controls.begin("Listed Project"));
    expect(onOpening).toHaveBeenCalledTimes(2);
  });

  it("keeps the minimum loading time but immediately enables a ready route with reduced motion", () => {
    setReducedMotion(true);
    const launcher = renderTransition();
    act(() => launcher.controls().ready("home"));

    advance(2599);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(launcher.surface().hasAttribute("inert")).toBe(true);

    advance(1);
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });

  it("does not reveal a reduced-motion route until its content is ready", () => {
    setReducedMotion(true);
    const launcher = renderTransition();
    advance(3000);
    expect(launcher.surface().hasAttribute("inert")).toBe(true);

    act(() => launcher.controls().ready("home"));
    advance(0);
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });

  it("ends the boot intro at once, without a fade, when its minimum time is over", () => {
    const launcher = renderTransition();
    act(() => launcher.controls().ready("home"));

    advance(2599);
    expect(document.getElementById("haptic-intro")).toBeTruthy();
    expect(launcher.surface().hasAttribute("inert")).toBe(true);

    advance(1);
    expect(document.getElementById("haptic-intro")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });

  it("unlocks the route when the project-open card's opacity fade finishes, ignoring unrelated transition events", () => {
    const launcher = renderTransition();
    const overlay = openProjectUntilFade(launcher);

    finishTransition(overlay.firstElementChild!);
    finishTransition(overlay, "transform");
    expect(launcher.surface().hasAttribute("inert")).toBe(true);

    finishTransition(overlay);
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });

  it("releases the route if the browser never reports the project-open card's fade completion", () => {
    const launcher = renderTransition();
    openProjectUntilFade(launcher);
    advance(649);
    expect(launcher.surface().hasAttribute("inert")).toBe(true);

    advance(1);
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });

  it("enables the visible route when reduced motion is turned on during the project-open card's fade", () => {
    const launcher = renderTransition();
    openProjectUntilFade(launcher);
    advance(100);
    expect(launcher.surface().hasAttribute("inert")).toBe(true);

    changeReducedMotion(true);
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });

  it("fades the project card out as soon as the editor is ready and the open has settled, whichever comes first", () => {
    for (const settleFirst of [false, true]) {
      const launcher = renderTransition();
      act(() => launcher.controls().ready("home"));
      advance(2600);
      act(() => launcher.controls().begin("Test Project"));
      launcher.setRoute("editor");
      act(() => (settleFirst ? launcher.controls().settle() : launcher.controls().ready("editor")));
      advance(5000);
      // However long the open takes, the card stays until both are true.
      expect(screen.getByRole("status").dataset.leaving).toBe("false");
      act(() => (settleFirst ? launcher.controls().ready("editor") : launcher.controls().settle()));
      advance(0);
      expect(screen.getByRole("status").dataset.leaving).toBe("true");
      cleanup();
    }
  });

  it("keeps no minimum time for the project card: with reduced motion a quick open enables the editor at once", () => {
    setReducedMotion(true);
    const launcher = renderTransition();
    act(() => launcher.controls().ready("home"));
    advance(2600);
    act(() => launcher.controls().begin("Test Project"));
    launcher.setRoute("editor");
    act(() => launcher.controls().settle());
    advance(1);
    expect(launcher.surface().hasAttribute("inert")).toBe(true);
    act(() => launcher.controls().ready("editor"));
    advance(0);
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });

  it("names each step of a Remote New Project, whichever of the editor mounting and the Publish comes first", () => {
    for (const publishFirst of [false, true]) {
      const launcher = renderTransition();
      act(() => launcher.controls().ready("home"));
      advance(2600);
      act(() => launcher.controls().begin("Forest Run", "creating"));
      expect(status()).toBe("Creating Project… 0%");
      act(() => launcher.controls().setPhase("opening"));
      expect(status()).toBe("Opening Project…");
      launcher.setRoute("editor");
      expect(status()).toBe("Preparing Editor…");
      if (publishFirst) {
        act(() => launcher.controls().setPhase("source-control"));
        act(() => launcher.controls().ready("editor"));
      } else {
        act(() => launcher.controls().ready("editor"));
        act(() => launcher.controls().setPhase("source-control"));
      }
      // The editor mounting beneath the card never hides the step still running.
      expect(status()).toBe("Initializing Source Control…");
      act(() => launcher.controls().settle());
      expect(status()).toBe("Ready");
      cleanup();
    }
  });

  it("opens a listed project as Opening project, then Preparing editor, and takes no step once it settled", () => {
    const launcher = renderTransition();
    // No project open is under way: the boot intro keeps its own status, and nothing starts one.
    act(() => launcher.controls().setPhase("creating"));
    expect(document.querySelector(".haptic-intro-status")?.textContent).toBe("Loading application");
    act(() => launcher.controls().ready("home"));
    advance(2600);
    act(() => launcher.controls().setPhase("creating"));
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
    act(() => launcher.controls().begin("Test Project"));
    expect(status()).toBe("Opening Project…");
    launcher.setRoute("editor");
    expect(status()).toBe("Preparing Editor…");
    // The open usually settles first; the editor is still being prepared then.
    act(() => launcher.controls().settle());
    expect(status()).toBe("Preparing Editor…");
    act(() => launcher.controls().ready("editor"));
    act(() => launcher.controls().setPhase("source-control"));
    expect(status()).toBe("Ready");
  });

  it("shows a creation's percent beside Creating Project, never lower, and only while it creates", () => {
    const launcher = renderTransition();
    act(() => launcher.controls().ready("home"));
    advance(2600);
    // Opening a project has no percent, even if one is reported.
    act(() => launcher.controls().begin("Test Project"));
    act(() => launcher.controls().setProgress(50));
    expect(status()).toBe("Opening Project…");
    act(() => launcher.controls().begin("Forest Run", "creating"));
    expect(status()).toBe("Creating Project… 0%");
    act(() => launcher.controls().setProgress(40));
    act(() => launcher.controls().setProgress(25));
    expect(status()).toBe("Creating Project… 40%");
    // The percent is outside the announced text.
    expect(document.querySelector(".haptic-splash-status [aria-hidden]")?.textContent).toBe(" 40%");
    act(() => launcher.controls().setProgress(100));
    expect(status()).toBe("Creating Project… 100%");
    act(() => launcher.controls().setPhase("opening"));
    expect(status()).toBe("Opening Project…");
    // A new creation starts again from 0.
    act(() => launcher.controls().begin("Second", "creating"));
    expect(status()).toBe("Creating Project… 0%");
  });

  it("restores the home route when opening a project is cancelled", () => {
    const launcher = renderTransition();
    act(() => launcher.controls().ready("home"));
    advance(2600);

    act(() => launcher.controls().begin("Cancelled Project"));
    expect(launcher.surface().hasAttribute("inert")).toBe(true);
    act(() => launcher.controls().settle());
    expect(screen.queryByRole("status")).toBeNull();
    expect(launcher.surface().hasAttribute("inert")).toBe(false);
  });
});
