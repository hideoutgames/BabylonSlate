import { describe, expect, it } from "vitest";
import {
  enqueueModelThumbnailJobs,
  subscribeModelThumbnailJobs,
  takeEarlyThumbnailJobs,
} from "./model-thumbnail-queue";

describe("model thumbnail queue", () => {
  it("delivers jobs to subscribers without blocking the caller", () => {
    const received: Array<{ guid: string }>[] = [];
    const stop = subscribeModelThumbnailJobs((jobs) => {
      received.push(jobs.map((job) => ({ guid: job.guid })));
    });
    enqueueModelThumbnailJobs([
      {
        guid: "model-1",
        path: "assets/hero.hasset",
        payload: { materialSlots: [] },
      },
    ]);
    expect(received).toEqual([[{ guid: "model-1" }]]);
    stop();
    enqueueModelThumbnailJobs([
      {
        guid: "model-2",
        path: "assets/rock.hasset",
        payload: { materialSlots: [] },
      },
    ]);
    expect(received).toHaveLength(1);
  });

  it("keeps the jobs that name a project until its capture host takes them, once", () => {
    const job = (guid: string, projectGuid?: string) => ({ guid, path: `assets/${guid}.hasset`, payload: {}, projectGuid });
    enqueueModelThumbnailJobs([job("dog", "project-a"), job("cat")]);
    enqueueModelThumbnailJobs([job("bird", "project-a"), job("fish", "project-b")]);
    expect(takeEarlyThumbnailJobs("project-a").map(({ guid }) => guid)).toEqual(["dog", "bird"]);
    expect(takeEarlyThumbnailJobs("project-a")).toEqual([]);
    // Another project was opened instead.
    expect(takeEarlyThumbnailJobs("project-b")).toEqual([]);
  });
});
