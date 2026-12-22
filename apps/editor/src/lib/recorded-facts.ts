import type { ReactNode } from "react";
import { humanizePropertyLabel } from "@haptic/editor-kit";

/** A recorded value under its name. */
export type Fact = { label: string; value: ReactNode };

function factText(value: unknown): string {
  if (value == null || value === "") return "–";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(2);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value;
  return Array.isArray(value) ? value.map(factText).join(", ") || "–" : JSON.stringify(value);
}

/** A record's fields as facts, named by their keys. */
export const recordFacts = (data: Record<string, unknown>): Fact[] =>
  Object.entries(data).map(([id, value]) => ({ label: humanizePropertyLabel(id), value: factText(value) }));
