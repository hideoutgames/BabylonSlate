import { useEffect, useRef, useState } from "react";
import { Button } from "@haptic/ui/components/button";
import { useDocumentActions, useEditorShellState } from "../context/document-context";
import { featureTestAutomationAllowed } from "../lib/feature-test-automation-gate";
import { hasBreakdownResumeMarker } from "../lib/feature-test-breakdown-marker";
import type { ListedProject } from "../lib/listed-projects";
import { FeatureTestCheckStatus } from "./feature-test-check-status";

interface ResumeStatus { message: string; cancel: (() => void) | null }

/** Takes a computer's request, if one waits, and opens the automated checks' own project for it once the device is cool. */
async function startAutomatedRun(
  takeRequest: boolean,
  listed: readonly ListedProject[],
  actions: Pick<ReturnType<typeof useDocumentActions>, "createEmptyProject" | "openListedProject">,
  setStatus: (status: ResumeStatus | null) => void,
): Promise<void> {
  const { AUTOMATION_PROJECT_NAME, takeAutomatedRun } = await import("../lib/feature-test-automation");
  const run = await takeAutomatedRun(takeRequest);
  if (!run) return;
  const show = (message: string) => setStatus({ message: `Automated run ${run.request.id}: ${message}`, cancel: () => void run.fail("cancelled") });
  show("starting");
  await run.waitForThermal(show);
  if (run.ended) return;
  const project = listed.find((entry) => entry.label === AUTOMATION_PROJECT_NAME && entry.tier !== "external");
  try {
    show(project ? "opening its project" : "creating its project");
    await run.openingProject(project ? "reused" : "created");
    if (project) await actions.openListedProject(project);
    else await actions.createEmptyProject(AUTOMATION_PROJECT_NAME, { kind: "feature-test" });
    run.expectClaim();
  } catch (error) {
    const reason = `its project did not open (${error instanceof Error ? error.message : String(error)})`;
    await run.fail(reason);
    setStatus({ message: `Automated run ${run.request.id} failed: ${reason}`, cancel: null });
  }
}

/**
 * On Home once the project list loads: a check a computer asked for (`feature-test-automation.ts`, only in builds that
 * allow it) opens its project, made first when there is none, where the check dialog starts it; a Breakdown waiting for its second pass (after the A/B's reload) reopens its
 * project, where the check dialog resumes it; one that cannot resume says so, and its report waits in the dialog.
 * The A/B code, which brings the check's runner, loads only when a resume marker is stored, and then a waiting request
 * is left for the next launch.
 */
export function FeatureTestCheckResume() {
  const { createEmptyProject, openListedProject } = useDocumentActions();
  const { listedProjects, homepageReady } = useEditorShellState();
  const [status, setStatus] = useState<ResumeStatus | null>(null);
  const handled = useRef(false);

  useEffect(() => {
    if (!homepageReady || handled.current) return;
    handled.current = true;
    const resuming = hasBreakdownResumeMarker();
    if (featureTestAutomationAllowed()) {
      void startAutomatedRun(!resuming, listedProjects, { createEmptyProject, openListedProject }, setStatus)
        .catch((error: unknown) => console.error("[editor] could not start an automated check", error));
    }
    if (!resuming) return;
    void Promise.all([import("../lib/feature-test-breakdown-ab"), import("../lib/feature-test-ab-deps")]).then(
      ([{ abandonSecondPass, resumeAfterLoad }, { FEATURE_TEST_AB_DEPS }]) => {
        const action = resumeAfterLoad(listedProjects, FEATURE_TEST_AB_DEPS);
        if (action.kind === "none") return;
        const abandoned = (reason: string, reported: boolean) => setStatus({
          message: `The Breakdown's second pass did not run: ${reason}.${reported ? " Its report is in Run Feature Test Check." : ""}`,
          cancel: null,
        });
        if (action.kind === "abandoned") {
          abandoned(action.reason, action.reported);
          return;
        }
        setStatus({
          message: `Reopening ${action.project.label} for the Breakdown's second pass`,
          cancel: () => abandonSecondPass(action.marker, "cancelled", FEATURE_TEST_AB_DEPS),
        });
        openListedProject(action.project).catch((error: unknown) => {
          const reason = `${action.project.label} did not reopen (${error instanceof Error ? error.message : String(error)})`;
          abandoned(abandonSecondPass(action.marker, reason, FEATURE_TEST_AB_DEPS), true);
        });
      },
      (error: unknown) => console.error("[editor] could not load the Feature Test Check resume", error),
    );
  }, [homepageReady, listedProjects, createEmptyProject, openListedProject]);

  if (!status) return null;
  const { cancel } = status;
  return (
    <FeatureTestCheckStatus message={status.message} action={cancel ? (
      <Button size="sm" variant="secondary" data-testid="feature-test-check-cancel" onClick={() => {
        cancel();
        setStatus(null);
      }}>
        Cancel
      </Button>
    ) : (
      <Button size="sm" variant="secondary" onClick={() => setStatus(null)}>Dismiss</Button>
    )} />
  );
}
