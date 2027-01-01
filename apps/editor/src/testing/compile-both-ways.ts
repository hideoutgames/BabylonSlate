/**
 * A project's scripts compiled as Play compiles them and as a package holds them, for tests that both compile alike.
 * Both keep the Development Only nodes and neither has a Simulation's probes. Play names a script by its asset's path and
 * a package by its GUID, so both read by GUID here, in class id order.
 */
import type { ScriptBundleEntry } from "@haptic/bridge";
import { defaultScalabilitySettings, type ProjectDocument } from "@haptic/core";
import { DocumentService } from "../services/document-service";
import { exportProjectGameArtifact } from "../services/export-game-artifact";
import { createPlayContentService } from "../services/play-content-service";
import type { ProjectService } from "../services/project-service";

const text = (value: string) => new TextEncoder().encode(value);

/** `loaded`: the assets Play has loaded when it compiles, by default every one the package holds. */
export async function compileBothWays(project: ProjectService, document: ProjectDocument, loaded?: readonly string[]): Promise<{
  play: ScriptBundleEntry[];
  exported: ScriptBundleEntry[];
}> {
  const artifact = await exportProjectGameArtifact(project, document, {
    platform: "web", previewBuild: true, scalability: defaultScalabilitySettings(),
    playerFiles: new Map([["index.html", text("<html></html>")], ["player.js", text("")]]),
  });
  if (!artifact.ok) throw new Error(artifact.error);
  const { manifest, files } = artifact.value;
  const exported = manifest.assets.filter((asset) => asset.type === "CompiledScript")
    .map((asset) => JSON.parse(new TextDecoder().decode(files.get(asset.path!))) as ScriptBundleEntry);
  const playContent = createPlayContentService({
    documents: new DocumentService(), project, readAssetChunk: async () => null,
    projectDocument: () => document, onGameScriptsCompiled: () => {},
  });
  const { bundles } = await playContent.compileGameScripts(new Set(loaded ?? manifest.assets.map((asset) => asset.guid)));
  const guidOf = (path: string) => project.registry?.getByPath(path)?.header.guid ?? path;
  const play = bundles.map(({ trustGatedNodes, ...script }): ScriptBundleEntry => {
    void trustGatedNodes;
    return { ...script, source: script.source.replaceAll(script.assetGuid, guidOf(script.assetGuid)), assetGuid: guidOf(script.assetGuid), anchors: script.anchors.map((anchor) => ({ ...anchor, assetGuid: guidOf(anchor.assetGuid) })) };
  });
  const ordered = (scripts: ScriptBundleEntry[]) => (JSON.parse(JSON.stringify(scripts)) as ScriptBundleEntry[])
    .sort((a, b) => a.classId < b.classId ? -1 : a.classId > b.classId ? 1 : 0);
  return { play: ordered(play), exported: ordered(exported) };
}
