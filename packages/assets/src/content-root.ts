import type { ProjectStorage } from "@haptic/core";
import { ASSETS_DIR } from "./hproject";

/**
 * Content roots make the registry root-aware from the first commit
 * (engineplan §10.2): the project root, one per enabled plugin, one per
 * enabled gameplay (not Editor Only) extension, and a synthetic kind for tests
 * that exercise a second root without a real plugin.
 */
export type ContentRootKind = "project" | "plugin" | "extension" | "synthetic";

export interface ContentRoot {
  id: string;
  kind: ContentRootKind;
  /**
   * The root's name as the Content Browser shows it (`Content`, `Engine Content`, a plugin's or extension's Display
   * Name). Errors about the root name it by this, never by its id; a root mounted without one (tests) falls back to
   * its id.
   */
  label?: string;
  /** Path prefix inside ProjectStorage holding this root's `.hasset` tree. */
  pathPrefix: string;
  /** Engine plugin and extension roots refuse create/delete/move. */
  readOnly?: boolean;
  /** Engine plugins and extensions mount from a separate storage; defaults to the registry's. */
  storage?: ProjectStorage;
}

/**
 * A root whose files live in the project folder (project content, project
 * plugins, project extensions): only these take part in the editor's external
 * change check. Engine plugins, engine extensions and extension-generated
 * assets mount from their own storage outside the project, which nothing in the
 * project folder changes; an extension's generated assets are even written
 * anew by every mount.
 */
export function isProjectFolderRoot(root: Pick<ContentRoot, "storage">): boolean {
  return root.storage === undefined;
}

export function projectContentRoot(id = "project"): ContentRoot {
  return { id, kind: "project", label: "Content", pathPrefix: ASSETS_DIR };
}

/**
 * Where a root's blob chunks live (in the root's storage): each root has its
 * own store, so the project's is `assets/.blobs` and a plugin's
 * `plugins/<name>/assets/.blobs`, and a copy between roots writes the blob
 * into the destination's.
 */
export function contentRootBlobFolder(root: Pick<ContentRoot, "pathPrefix">): string {
  return `${root.pathPrefix}/.blobs`;
}

export function pluginContentRoot(options: {
  id: string;
  label?: string;
  pathPrefix: string;
  readOnly?: boolean;
  storage?: ProjectStorage;
}): ContentRoot {
  return {
    id: options.id,
    kind: "plugin",
    label: options.label,
    pathPrefix: options.pathPrefix,
    readOnly: options.readOnly,
    storage: options.storage,
  };
}

/** `extension:<extensionGuid>`, the root of a gameplay extension's `assets/` folder. */
export function extensionContentRootId(extensionGuid: string): string {
  return `extension:${extensionGuid}`;
}

const EXTENSION_GENERATED_ROOT_PREFIX = "extension-generated:";

/**
 * `extension-generated:<extensionGuid>`, the read-only root holding the Class
 * and Enum assets generated from an extension's `contributes.classes` and
 * `contributes.enums`. Never `extension:<guid>`, so the Content Browser, which
 * lists only those, never shows it.
 */
export function extensionGeneratedContentRootId(extensionGuid: string): string {
  return `${EXTENSION_GENERATED_ROOT_PREFIX}${extensionGuid}`;
}

/** Whether a content root id names an extension's generated root. */
export function isExtensionGeneratedRootId(id: string): boolean {
  return id.startsWith(EXTENSION_GENERATED_ROOT_PREFIX) && id.length > EXTENSION_GENERATED_ROOT_PREFIX.length;
}

/** `extension-generated/<extensionGuid>`: where the generated root keeps its assets in its own storage. */
export function extensionGeneratedPathPrefix(extensionGuid: string): string {
  return `extension-generated/${extensionGuid}`;
}

/**
 * The generated root over `storage`, which holds its assets under `extensionGeneratedPathPrefix`; always read-only.
 * `label` is the extension's Display Name: its generated assets belong to it.
 */
export function extensionGeneratedContentRoot(extensionGuid: string, storage: ProjectStorage, label?: string): ContentRoot {
  return {
    id: extensionGeneratedContentRootId(extensionGuid),
    kind: "extension",
    label,
    pathPrefix: extensionGeneratedPathPrefix(extensionGuid),
    readOnly: true,
    storage,
  };
}

export function extensionContentRoot(options: {
  extensionGuid: string;
  label?: string;
  pathPrefix: string;
  readOnly?: boolean;
  storage?: ProjectStorage;
}): ContentRoot {
  return {
    id: extensionContentRootId(options.extensionGuid),
    kind: "extension",
    label: options.label,
    pathPrefix: options.pathPrefix,
    readOnly: options.readOnly,
    storage: options.storage,
  };
}
