import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { storedProjectAppearance, type ProjectAppearance, type ProjectFolderHandle, type ProjectMetadata, type ProjectStorage } from "@haptic/core";
import type { ProjectTemplateCatalogEntry } from "@haptic/assets";
import type { createAppSettingsStore } from "@haptic/vfs";
import {
  listedProjectsFromRecents,
  recentProjectsWithOpenedProject,
  removeDeletesProject,
  syncRecentProjectCover,
  withRecentProjectCovers,
  type ListedProject,
  type UpdateListedProjectOptions,
} from "../lib/listed-projects";
import type { ProjectService } from "../services/project-service";
import { loadTemplateCards } from "../services/template-service";
import type { AppRoute, DocumentActions } from "./document-context-types";
import { useRefState } from "./use-ref-state";

export interface ProjectListDeps {
  projectService: ProjectService;
  settingsStore: ReturnType<typeof createAppSettingsStore>;
  /** Homepage refreshes the list whenever the app comes back to the foreground. */
  route: AppRoute;
  /** App-private storage holding the recent projects' pictures. */
  ensureDerived: () => Promise<ProjectStorage>;
}

/**
 * Homepage's project list and templates, and the recent projects in app
 * settings behind the list. Every callback keeps its identity for the
 * provider's lifetime.
 */
export function useProjectList({
  projectService,
  settingsStore,
  route,
  ensureDerived,
}: ProjectListDeps) {
  const [listedProjects, setListedProjects] = useState<ListedProject[]>([]);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [homepageReady, setHomepageReady] = useState(false);
  const templatesRef = useRef<ProjectTemplateCatalogEntry[]>([]);
  const [templates, setTemplates] = useRefState(templatesRef);

  /** The picture's copy only decorates a card: one that cannot be written or removed never stops an open, edit or delete. */
  const syncCover = useCallback(async (id: string, appearance: ProjectAppearance | undefined) => {
    try {
      await syncRecentProjectCover(await ensureDerived(), id, appearance);
    } catch (error) {
      console.warn("[editor] could not update the Homepage's copy of a project picture", error);
    }
  }, [ensureDerived]);

  const recordRecent = useCallback(
    async (
      handle: ProjectFolderHandle | null,
      metadata: ProjectMetadata,
      sourceControl: boolean,
    ) => {
      if (!handle) return;
      await syncCover(handle.id, metadata.appearance);
      try {
        await settingsStore.update((settings) => {
          settings.recents = recentProjectsWithOpenedProject(
            settings.recents,
            handle,
            metadata,
            new Date().toISOString(),
            sourceControl,
          );
        });
      } catch (error) {
        // Settings that could not be read are never written over; the project opens all the same.
        console.warn("[editor] could not add the project to the Homepage's list", error);
      }
    },
    [settingsStore, syncCover],
  );

  const refreshProjectList = useCallback(async () => {
    const fromStorage = await projectService.listProjects();
    const { recents } = await settingsStore.load();
    // App storage has no other way in, so every project there is listed, opened from here before or not.
    const recentIds = new Set(recents.map((recent) => recent.id));
    const unopened = await Promise.all(fromStorage
      .filter((project) => project.tier !== "external" && !recentIds.has(project.id))
      .map((project) => projectService.describeStoredProject(project)));
    setListedProjects(await withRecentProjectCovers(await ensureDerived(), [
      ...listedProjectsFromRecents(recents, fromStorage),
      ...unopened.filter((project) => project !== null),
    ]));
    setNeedsReconnect(await projectService.needsReconnect());
  }, [ensureDerived, projectService, settingsStore]);

  // Projects can be deleted outside the editor (e.g. in Files on iPad) while it is in the background.
  useEffect(() => {
    if (route !== "home") return;
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshProjectList().catch((error: unknown) => console.warn("[editor] could not refresh the project list", error));
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [route, refreshProjectList]);

  const refreshTemplates = useCallback(async () => {
    setTemplates(await loadTemplateCards());
  }, [setTemplates]);

  const updateListedProject = useCallback(
    async (handle: ProjectFolderHandle, details: UpdateListedProjectOptions) => {
      const trimmed = details.name.trim();
      if (!trimmed) return;
      const stored = await projectService.updateListedProject(handle, {
        ...details,
        name: trimmed,
      });
      if (details.appearance) await syncCover(handle.id, details.appearance);
      try {
        await settingsStore.update((settings) => {
          settings.recents = settings.recents.map((recent) =>
            recent.id === handle.id
              ? {
                  ...recent,
                  name: trimmed,
                  ...(stored ? { appearance: stored } : details.appearance ? { appearance: storedProjectAppearance(details.appearance) } : {}),
                }
              : recent,
          );
        });
      } finally {
        // The project itself has changed, also when the list's own entry could not be written.
        await refreshProjectList();
      }
    },
    [projectService, refreshProjectList, settingsStore, syncCover],
  );

  const removeListedProject = useCallback(
    async (handle: ProjectFolderHandle) => {
      const deletes = removeDeletesProject(handle.tier);
      if (deletes) await projectService.deleteListedProject(handle);
      try {
        await settingsStore.update((settings) => {
          settings.recents = settings.recents.filter(
            (recent) => recent.id !== handle.id,
          );
        });
      } catch (error) {
        // The project itself is gone: the list is read again without it.
        if (!deletes) throw error;
        console.warn("[editor] could not take the deleted project off the Homepage's list", error);
      }
      await syncCover(handle.id, undefined);
      await refreshProjectList();
    },
    [projectService, refreshProjectList, settingsStore, syncCover],
  );

  const actions = useMemo(
    (): Pick<
      DocumentActions,
      | "refreshTemplates"
      | "updateListedProject"
      | "removeListedProject"
    > => ({
      refreshTemplates,
      updateListedProject,
      removeListedProject,
    }),
    [
      refreshTemplates,
      updateListedProject,
      removeListedProject,
    ],
  );

  return {
    listedProjects,
    needsReconnect,
    setNeedsReconnect,
    homepageReady,
    setHomepageReady,
    templates,
    templatesRef,
    recordRecent,
    refreshProjectList,
    refreshTemplates,
    actions,
  };
}
