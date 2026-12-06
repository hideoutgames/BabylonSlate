import { expect, it } from "vitest";
import { PlayBreakResume } from "./play-break-resume";

it("shows the view after a tick that did not stop again", () => {
  const resume = new PlayBreakResume();
  resume.stopped();
  const mark = resume.mark();
  expect(resume.begin(mark)).toBe(true);
  expect(resume.settle(mark)).toBe(true);
  // Settled once: the fallback that follows the tick shows nothing again.
  expect(resume.settle(mark)).toBe(false);
});

it("keeps the view hidden when Play stops again during the wait or before Resume completed", () => {
  const resume = new PlayBreakResume();
  resume.stopped();
  const mark = resume.mark();
  expect(resume.begin(mark)).toBe(true);
  resume.stopped();
  expect(resume.settle(mark)).toBe(false);

  // A stop that lands while Resume is on its way: the Resume never starts a wait.
  const late = resume.mark();
  resume.stopped();
  expect(resume.begin(late)).toBe(false);
  expect(resume.settle(late)).toBe(false);
});

it("keeps Play stopped when it is paused again during the wait", () => {
  const resume = new PlayBreakResume();
  resume.stopped();
  const mark = resume.mark();
  expect(resume.cancel()).toBe(false);
  expect(resume.begin(mark)).toBe(true);
  expect(resume.cancel()).toBe(true);
  expect(resume.settle(mark)).toBe(false);
});
