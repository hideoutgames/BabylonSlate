import { describe, expect, it } from "vitest";
import { risingProgress, sourceFilesProgress, sourcePreparationProgress } from "./load-progress";

describe("load progress", () => {
  const reported = (values: readonly number[]) => {
    const sent: number[] = [];
    const report = risingProgress((progress) => sent.push(progress));
    for (const value of values) report(value);
    return sent;
  };

  it("reports only what rises, so a total that grows while its files arrive never steps the load back", () => {
    // 3 of 4, then two more files were found: 3 of 6.
    expect(reported([0.25, 0.5, 0.75, 0.5, 0.66, 0.83, 1])).toEqual([0.25, 0.5, 0.75, 0.83, 1]);
  });

  it("reports at most once per percent, however many files or shaders a load counts", () => {
    const sent = reported(Array.from({ length: 5000 }, (_, index) => (index + 1) / 5000));
    expect(sent.length).toBeLessThanOrEqual(100);
    expect(sent.length).toBeGreaterThan(90);
    // Steps of exactly a percent are reported, though their sums are not exact.
    expect(reported([0.07, 0.08, 0.09, 0.1])).toHaveLength(4);
  });

  it("ignores a fraction of nothing and holds what is above 1", () => {
    expect(reported([0 / 0, 0.2, Number.NaN, 7, 8])).toEqual([0.2, 1]);
  });

  it("gives a source's files 0 to 0.7 and their preparation the rest, short of 1 until the load completes", () => {
    expect([0, 0.5, 1, 2].map(sourceFilesProgress)).toEqual([0, 0.35, 0.7, 0.7]);
    expect(sourcePreparationProgress(0)).toBe(sourceFilesProgress(1));
    expect(sourcePreparationProgress(0.5)).toBeCloseTo(0.85);
    expect(sourcePreparationProgress(1)).toBe(0.99);
  });
});
