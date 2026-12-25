import type { FeatureTestCheckReport } from "../services/feature-test-check";
import { collectDiagnosticEnvironment } from "./diagnostic-info";
import { clearUnfinishedCheck, formatOtherBuildCheck, loadSavedCheckRecord } from "./feature-test-check-record";
import { formatFeatureTestCheckReport } from "./feature-test-check-report";

/** A stored check as text; `report` is null where this build could only show the record as it was stored. */
export interface SavedCheck {
  text: string;
  report: FeatureTestCheckReport | null;
}

/**
 * The report a check the app stopped during, or a finished one not yet shown, left behind; null without one. The
 * dialog mounts with the project, so a stored report of this build that cannot be formatted is discarded rather than
 * breaking it. Another build's record is always kept, marked as such, as text when this build cannot format it
 * (`formatOtherBuildCheck`). `stoppedBy`: what stopped the check, where the host knows it.
 */
export function savedCheck(stoppedBy?: string): SavedCheck | null {
  const saved = loadSavedCheckRecord();
  if (!saved) return null;
  if (stoppedBy && saved.report?.unfinished) saved.report.unfinished.stoppedBy = stoppedBy;
  const format = (report: FeatureTestCheckReport) => formatFeatureTestCheckReport(report, collectDiagnosticEnvironment());
  if (saved.kind === "other build") return formatOtherBuildCheck(saved, format);
  try {
    return { report: saved.report, text: format(saved.report) };
  } catch (error) {
    clearUnfinishedCheck();
    console.error("[editor] discarded a saved Feature Test Check report it could not format", error);
    return null;
  }
}
