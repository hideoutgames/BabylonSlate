import { createContext, useContext, useSyncExternalStore } from "react";
import type { ProjectFolderPresence, ProjectFolderPresenceState } from "../lib/project-folder-presence";

/** The open project's folder presence, owned by `DocumentProvider`. */
export const ProjectFolderPresenceContext = createContext<ProjectFolderPresence | null>(null);

const REACHABLE: ProjectFolderPresenceState = { missing: false };
const noSubscription = () => () => {};

/** The presence and its state; reachable outside a `DocumentProvider`. */
export function useProjectFolderPresence(): { presence: ProjectFolderPresence | null; state: ProjectFolderPresenceState } {
  const presence = useContext(ProjectFolderPresenceContext);
  const state = useSyncExternalStore(presence?.subscribe ?? noSubscription, presence?.getSnapshot ?? (() => REACHABLE));
  return { presence, state };
}
