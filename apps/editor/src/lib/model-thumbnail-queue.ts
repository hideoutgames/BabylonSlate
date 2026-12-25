export type ModelThumbnailJob = {
  guid: string;
  path: string;
  payload: Record<string, unknown>;
  type?: "Texture" | "Model" | "Animation" | "Material" | "Class" | "Sprite" | "Tileset" | "Tilemap";
  onlyIfMissing?: boolean;
  /** Saved asset identity captured when generation was requested. */
  cacheKey?: string;
  projectGuid?: string;
};

type Listener = (jobs: ModelThumbnailJob[]) => void;

const listeners = new Set<Listener>();

/** Jobs queued while no capture host was there, by project: one takes over its model files while its editor still opens. */
const earlyJobs = new Map<string, ModelThumbnailJob[]>();

export function subscribeModelThumbnailJobs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function enqueueModelThumbnailJobs(jobs: ModelThumbnailJob[]): void {
  if (jobs.length === 0) return;
  if (listeners.size === 0) {
    for (const job of jobs) if (job.projectGuid) earlyJobs.set(job.projectGuid, [...earlyJobs.get(job.projectGuid) ?? [], job]);
  }
  for (const listener of listeners) listener(jobs);
}

/** The jobs queued for the project before its capture host was there, handed out once. Those of other projects go. */
export function takeEarlyThumbnailJobs(projectGuid: string): ModelThumbnailJob[] {
  const jobs = earlyJobs.get(projectGuid) ?? [];
  earlyJobs.clear();
  return jobs;
}

/** Capture hosts with work in hand: a queue draining, or a new project's assets being listed for it. */
const busyHosts = new Set<object>();

/** A capture host's report: whether it has queued or running work (`modelThumbnailsBusy`). */
export function setModelThumbnailWork(host: object, busy: boolean): void {
  if (busy) busyHosts.add(host);
  else busyHosts.delete(host);
}

/** Whether a Content Browser capture is queued or running on the shared Engine. */
export function modelThumbnailsBusy(): boolean {
  return busyHosts.size > 0;
}

const projectsAwaitingThumbnails = new Set<string>();

/**
 * Marks a project just made from a template or imported, which brings no
 * thumbnails: its first editor session generates one for every asset that has one.
 */
export function requestProjectThumbnails(projectGuid: string): void {
  projectsAwaitingThumbnails.add(projectGuid);
}

/** Whether the project was marked by `requestProjectThumbnails`; clears the mark. */
export function takeProjectThumbnailRequest(projectGuid: string): boolean {
  return projectsAwaitingThumbnails.delete(projectGuid);
}
