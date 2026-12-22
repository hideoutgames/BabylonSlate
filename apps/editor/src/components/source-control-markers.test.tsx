import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LockBadge, LockGlyph, StatusMarker, type SourceControlStatus } from "./source-control-markers";

afterEach(cleanup);

/** The glyph a marker draws: Lucide's icon name, or its text. */
function glyph(element: HTMLElement): string {
  const svg = element.querySelector("svg");
  if (svg) return [...svg.classList].find((name) => name.startsWith("lucide-")) ?? "svg";
  return element.textContent ?? "";
}

describe("StatusMarker", () => {
  it.each<[SourceControlStatus, string, string]>([
    ["added", "Added", "lucide-plus"],
    ["deleted", "Deleted", "lucide-minus"],
    ["removed", "Removed", "lucide-minus"],
    ["modified", "Modified", "M"],
    ["changed", "Changed", "M"],
  ])("marks %s with its word as the name and a %s glyph", (status, label, expected) => {
    render(<StatusMarker status={status} />);
    const marker = screen.getByRole("img", { name: label });
    expect(glyph(marker)).toBe(expected);
    // The letters it replaces never show.
    expect(marker.textContent).not.toMatch(/[AD]/);
  });

  it("puts the same glyph in a solid chip for a tile", () => {
    render(<StatusMarker status="added" variant="badge" />);
    const marker = screen.getByRole("img", { name: "Added" });
    expect(glyph(marker)).toBe("lucide-plus");
    expect(marker.className).toContain("bg-popover");
  });
});

describe("LockBadge", () => {
  it("names this device's lock and draws it quietly: a muted lock in a row, in a plain chip on a tile", () => {
    render(<><LockBadge state="mine" ownerName="ada" size="sm" /><LockBadge state="mine" ownerName="ada" /></>);
    const [row, tile] = screen.getAllByRole("img", { name: "Locked by You" });
    for (const badge of [row!, tile!]) {
      expect(badge.getAttribute("title")).toBe("Locked by You");
      expect(badge.dataset.lockState).toBe("mine");
      expect(glyph(badge)).toBe("lucide-lock");
      expect(badge.className).not.toContain("destructive");
    }
    expect(row!.className).not.toContain("bg-popover");
    expect(tile!.className).toContain("bg-popover");
  });

  it("names someone else's lock by its holder and draws it outlined with a person", () => {
    render(<LockBadge state="theirs" ownerName="Bob" />);
    const badge = screen.getByRole("img", { name: "Locked by Bob" });
    expect(badge.getAttribute("title")).toBe("Locked by Bob");
    expect(badge.dataset.lockState).toBe("theirs");
    expect(glyph(badge)).toBe("lucide-user-lock");
    expect(badge.className).toContain("border-destructive");
  });

  it("names a holder the host did not name", () => {
    render(<LockBadge state="theirs" />);
    expect(screen.getByRole("img", { name: "Locked by Another User" })).toBeTruthy();
  });
});

describe("LockGlyph", () => {
  it("draws this device's lock bare in the text colour and someone else's with a person in the destructive colour", () => {
    render(<><LockGlyph state="mine" /><LockGlyph state="theirs" ownerName="Bob" /></>);
    const mine = screen.getByRole("img", { name: "Locked by You" });
    expect(mine.getAttribute("title")).toBe("Locked by You");
    expect(glyph(mine)).toBe("lucide-lock");
    expect(mine.className).not.toContain("text-destructive");
    expect(mine.className).not.toContain("bg-");
    const theirs = screen.getByRole("img", { name: "Locked by Bob" });
    expect(theirs.getAttribute("title")).toBe("Locked by Bob");
    expect(glyph(theirs)).toBe("lucide-user-lock");
    expect(theirs.className).toContain("text-destructive");
    expect(theirs.className).not.toContain("bg-");
  });
});
