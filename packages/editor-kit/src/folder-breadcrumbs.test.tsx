import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FolderBreadcrumbs } from "./folder-breadcrumbs";

afterEach(cleanup);

const ROOT = { path: "assets", label: "Content" };
const COLOR = /^(hover:)?(text|bg)-/;

/** A crumb's classes that set its box, size and weight: everything but colour. */
function layoutClasses(crumb: HTMLElement): string[] {
  return [...crumb.classList].filter((name) => !COLOR.test(name) && name !== "cursor-default").sort();
}

describe("FolderBreadcrumbs", () => {
  it.each([false, true])("gives the current folder the same box and weight as its ancestors, told apart by colour only (touch %s)", (touch) => {
    render(<FolderBreadcrumbs root={ROOT} path="assets/Characters/Heroes" onNavigate={() => {}} touch={touch} />);
    const crumbs = screen.getAllByTestId("folder-breadcrumb");
    expect(crumbs.map((crumb) => crumb.textContent)).toEqual(["Content", "Characters", "Heroes"]);
    const current = crumbs[2]!;
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.classList.contains("text-foreground")).toBe(true);
    for (const ancestor of crumbs.slice(0, 2)) {
      expect(ancestor.getAttribute("aria-current")).toBeNull();
      expect(ancestor.classList.contains("text-muted-foreground")).toBe(true);
      expect(layoutClasses(ancestor)).toEqual(layoutClasses(current));
    }
    expect(layoutClasses(current)).toContain("font-normal");
    expect(layoutClasses(current).some((name) => /^font-(medium|semibold|bold)$/.test(name))).toBe(false);
  });
});
