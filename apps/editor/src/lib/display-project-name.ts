import { exportFileStem } from "@haptic/core";

/** Export Project download filename: the project's name (`exportFileStem`), then `-Project.zip`, as packages end in their platform. */
export function projectArchiveDownloadName(name: string): string {
  return `${exportFileStem(name, "-Project.zip")}-Project.zip`;
}
