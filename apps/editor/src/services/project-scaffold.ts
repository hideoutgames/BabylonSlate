import {
  classIdForAssetPath,
  createDefaultInputAssets,
  createEmptyLayouts,
  MAIN_CLASS_FILE,
  MAIN_SCENE_FILE,
  PROJECT_CREATION_MARKER,
  PROJECT_FILE,
  resolvePixelsPerUnit,
  safeProjectFolderName,
  type ProjectDocument,
  type ProjectFolderHandle,
  type ProjectStorage,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { DEFAULT_MODEL_IMPORT_SCALE, type AssetRegistry } from "@haptic/assets";
import type { NavMeshGenerateInput } from "@haptic/navigation";
import { createAppSettingsStore } from "@haptic/vfs";
import { newAssetFileName } from "../lib/class-asset-lookup";
import type { ProjectService } from "./project-service";

export type OwnedFolder = { handle: ProjectFolderHandle; createdHere: boolean };

/** Entries that do not make a folder "non-empty": our own marker and OS file-browser metadata. */
const IGNORED_PROJECT_FOLDER_ENTRIES = new Set([PROJECT_CREATION_MARKER, ".DS_Store", "Thumbs.db", "desktop.ini"]);

/** True when the current folder holds nothing a scaffold could overwrite. */
export async function projectFolderIsEmpty(storage: ProjectStorage): Promise<boolean> {
  const entries = await storage.readdir(".");
  return entries.every((entry) => IGNORED_PROJECT_FOLDER_ENTRIES.has(entry.name));
}

/** New projects are scaffolded only into an empty folder, never over existing files. */
export async function assertEmptyProjectFolder(storage: ProjectStorage): Promise<void> {
  if (!(await projectFolderIsEmpty(storage))) {
    throw new Error("This folder already contains files but no project.json. Choose an empty folder or open an existing project.");
  }
}

/** Opens the Documents-tier folder for a project named `projectName` (`safeProjectFolderName`), recording whether this call created it. */
export async function openOwnedDocumentsProject(storage: ProjectStorage, projectName: string): Promise<OwnedFolder> {
  const name = safeProjectFolderName(projectName);
  const known = await storage.listProjects();
  const handle = await storage.openDocumentsProject(name);
  const registered = known.some((p) => p.id === handle.id);
  let empty = false;
  if (!registered) {
    try {
      empty = (await storage.readdir(".")).length === 0;
    } catch {
      empty = false;
    }
  }
  if (await storage.exists(PROJECT_CREATION_MARKER)) {
    // A marker beside a project.json is stale (left by a creation that wrote its project but stopped before removing
    // the marker): the project is kept, and the folder is not this call's to fill.
    if (await storage.exists(PROJECT_FILE)) {
      await storage.remove(PROJECT_CREATION_MARKER);
      return { handle, createdHere: false };
    }
    // Only fresh app-owned folders receive the marker. A retry can use a
    // different template, so discard the interrupted scaffold's files.
    if (storage.deleteProject) {
      await storage.deleteProject(handle);
      return { handle: await storage.openDocumentsProject(name), createdHere: true };
    }
    for (const entry of await storage.readdir(".")) await storage.remove(entry.name);
    return { handle, createdHere: true };
  }
  return { handle, createdHere: !registered && empty };
}

export async function scaffoldOwnedProject<T>(
  storage: ProjectStorage,
  owned: OwnedFolder | null,
  scaffold: () => Promise<T>,
): Promise<T> {
  try {
    if (owned?.createdHere) await storage.writeText(PROJECT_CREATION_MARKER, "Project creation in progress\n");
    const result = await scaffold();
    if (owned?.createdHere && storage.getCurrentFolder()?.id === owned.handle.id) {
      await storage.remove(PROJECT_CREATION_MARKER);
    }
    return result;
  } catch (cause) {
    // A failed scaffold leaves a registered folder that never reaches the
    // recents list but still blocks the name via the project-file check.
    // Drop only folders this call created itself and still owns;
    // user-picked folders and pre-existing folders stay.
    if (
      owned?.createdHere &&
      storage.deleteProject &&
      storage.getCurrentFolder()?.id === owned.handle.id
    ) {
      try {
        await storage.deleteProject(owned.handle);
      } catch (cleanupError) {
        console.warn(
          `Could not remove partially created project "${owned.handle.name}"`,
          cleanupError,
        );
      }
    }
    throw cause;
  }
}

/** The project writes a starter scaffold makes after the empty project exists. */
export interface StarterScaffoldHost extends Pick<ProjectService, "saveDocument" | "loadDocument" | "saveProject" | "writeSceneNavmeshChunk"> {
  readonly storage: ProjectStorage;
  registry(): AssetRegistry | null;
  /** The identity a write of `path` keeps. */
  guidForAsset(path: string): Promise<string>;
  /** Guids a scaffold embedded in other documents before writing these paths. */
  readonly reservedAssetGuids: Map<string, string>;
}

/** Navmesh bake for scaffolds: the bake worker in the app, Recast directly in unit tests. */
async function generateFeatureTestNavMesh(input: NavMeshGenerateInput): Promise<Uint8Array> {
  if (typeof Worker === "function" && import.meta.env.MODE !== "test") {
    const { createNavBakeWorker } = await import("./nav-bake-worker-host");
    const worker = createNavBakeWorker();
    try {
      return await worker.generate(input);
    } finally {
      worker.terminate();
    }
  }
  const { generateNavMesh } = await import("@haptic/navigation/bake");
  return generateNavMesh(input);
}

/** A starter's FBX as the Content Browser converts it: on the FBX worker in the app, in place where there is no `Worker` (unit tests). */
export async function convertStarterFbx(file: { name: string; bytes: Uint8Array }): Promise<Uint8Array> {
  if (typeof Worker !== "function") return (await import("@haptic/render/fbx-conversion")).convertFbxToGlb(file);
  const { convertFbxOnWorker } = await import("@haptic/render/fbx-import");
  // The worker takes the bytes it is given, so it gets a copy.
  return convertFbxOnWorker({ name: file.name, bytes: file.bytes.slice() });
}

export async function createInputAssets(host: StarterScaffoldHost): Promise<void> {
  await host.storage.mkdir("assets/Input", true);
  for (const { type, name, ...payload } of createDefaultInputAssets()) {
    const path = `assets/Input/${newAssetFileName(type, name)}`;
    await host.saveDocument(type === "InputAction" ? "input-action" : "input-axis", path, payload);
  }
}

/** Basic 3D starter content. Loaded on first use, like the FeatureTest scaffold, so it stays out of startup. */
export async function scaffoldKenneyMannequinEmpty(
  host: StarterScaffoldHost,
  document: ProjectDocument,
  options: { modelImportScale?: number; floor: boolean },
): Promise<void> {
  const registry = host.registry();
  if (!registry) {
    throw new Error("Asset registry is not mounted.");
  }
  const [{ applyKenneyMannequinEmptyScaffold, MANNEQUIN_CLASS_FILE, withStarterCamera, withStarterFloor }, { loadKenneyMannequinGlb }] = await Promise.all([
    import("../lib/scaffold-empty-3d"),
    import("../lib/kenney-mannequin"),
  ]);
  const scene = (await host.loadDocument(
    "scene",
    MAIN_SCENE_FILE,
  )) as SerializedScene;
  const next = await applyKenneyMannequinEmptyScaffold({
    registry,
    scene,
    mannequinBytes: await loadKenneyMannequinGlb(),
    modelImportScale: options.modelImportScale ?? (await createAppSettingsStore().load()).modelImportDefaultScale,
  });
  await host.saveDocument("scene", MAIN_SCENE_FILE, options.floor ? withStarterCamera(withStarterFloor(next)) : next);
  if (await host.storage.exists(MAIN_CLASS_FILE)) {
    await host.storage.remove(MAIN_CLASS_FILE);
  }
  const classPath = `assets/${MANNEQUIN_CLASS_FILE}`;
  document.graphs = [classPath];
  await host.saveProject(document, createEmptyLayouts());
}

/** The Class that Basic 2D starts with, named like its Sprite. */
export const BASIC_2D_CLASS_FILE = "assets/Robot.class.hasset";

/**
 * Basic 2D starter content: the robot Texture and Sprite, the starter Class's Sprite component and the placed robot.
 * Loaded on first use, like the Basic 3D scaffold, so it stays out of startup.
 */
export async function scaffoldBasic2D(host: StarterScaffoldHost, document: ProjectDocument): Promise<void> {
  const registry = host.registry();
  if (!registry) throw new Error("Asset registry is not mounted.");
  const [{ applyBasic2DStarterScaffold, BASIC_2D_ROBOT_PATH }, { loadEngineContentBytes }] = await Promise.all([
    import("../lib/scaffold-basic-2d"),
    import("../lib/engine-content"),
  ]);
  const next = await applyBasic2DStarterScaffold({
    registry,
    scene: (await host.loadDocument("scene", MAIN_SCENE_FILE)) as SerializedScene,
    classGraph: (await host.loadDocument("graph", BASIC_2D_CLASS_FILE)) as SerializedGraph,
    classId: classIdForAssetPath(BASIC_2D_CLASS_FILE),
    robotBytes: await loadEngineContentBytes(BASIC_2D_ROBOT_PATH),
    pixelsPerUnit: resolvePixelsPerUnit(document.settings.twoD.pixelsPerUnit),
  });
  await host.saveDocument("graph", BASIC_2D_CLASS_FILE, next.classGraph);
  await host.saveDocument("scene", MAIN_SCENE_FILE, next.scene);
}

/**
 * FeatureTest starter: every engine feature on top of Basic 3D. Lazily
 * loaded so its scaffold code stays out of the editor startup chunk.
 */
export async function scaffoldFeatureTest(host: StarterScaffoldHost, document: ProjectDocument): Promise<void> {
  const registry = host.registry();
  if (!registry) throw new Error("Asset registry is not mounted.");
  const [{ applyFeatureTestScaffold }, content] = await Promise.all([
    import("../lib/feature-test"),
    import("../lib/engine-content"),
  ]);
  let result: Awaited<ReturnType<typeof applyFeatureTestScaffold>>;
  try {
    result = await applyFeatureTestScaffold({
      mainScenePath: MAIN_SCENE_FILE,
      host: {
        registry,
        saveDocument: (kind, path, payload, options) => host.saveDocument(kind, path, payload, options),
        loadDocument: (kind, path) => host.loadDocument(kind, path),
        // References are written before their targets, so the guid must hold until the save.
        guidForAsset: async (path) => {
          const guid = await host.guidForAsset(path);
          if (!registry.getByPath(path)) host.reservedAssetGuids.set(path, guid);
          return guid;
        },
        writeSceneNavmeshChunk: (path, bytes, payload) => host.writeSceneNavmeshChunk(path, bytes, payload),
        loadBytes: content.loadEngineContentBytes,
        loadOptional: content.loadOptionalEngineContent,
        generateNavMesh: generateFeatureTestNavMesh,
        modelImportScale: DEFAULT_MODEL_IMPORT_SCALE,
        convertFbx: convertStarterFbx,
      },
    });
  } finally {
    host.reservedAssetGuids.clear();
  }
  const paths = registry.listDocumentPaths({ rootId: "project" });
  document.scenes = paths.scenes;
  document.graphs = paths.graphs;
  document.settings = result.applySettings(document.settings);
  await host.saveProject(document, createEmptyLayouts());
}
