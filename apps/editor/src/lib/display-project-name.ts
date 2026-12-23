/** Export Project download filename: project name with spaces as `_`, then `-Project.zip`, as packages end in their platform. */
export function projectArchiveDownloadName(name: string): string {
  return `${name.replace(/\s+/g, "_")}-Project.zip`;
}
