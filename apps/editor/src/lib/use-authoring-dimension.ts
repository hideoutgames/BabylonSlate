import { useEffect, useState } from "react";
import { useProjectState, useRegistryState } from "../context/document-context";
import { followedScene, knownAuthoringDimension, readAuthoringDimension, type AuthoringDimension } from "./authoring-dimension";
import { useOpenDocumentsOfKinds } from "./use-open-documents-of-kinds";

const SCENE_KINDS = ["scene"] as const;

/**
 * Whether the project's Classes are edited in 2D or 3D and for which Physics World: the open Scene's, else the Startup
 * Scene's, so a Class reads the same whichever tabs are open and after a reload. Null while a Scene no tab holds is read.
 */
export function useAuthoringDimension(): AuthoringDimension | null {
  const { projectDocument } = useProjectState();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const scenes = useOpenDocumentsOfKinds(SCENE_KINDS);
  const [lastRead, setLastRead] = useState<{ guid: string; dimension: AuthoringDimension } | null>(null);
  void registryEpoch; // Registry entries change without replacing the registry.
  const followed = followedScene(scenes, null, projectDocument?.settings.startupSceneGuid, assetRegistry);
  const unread = followed && "guid" in followed ? followed.guid : null;
  const known = knownAuthoringDimension(followed, assetRegistry) ?? (lastRead && lastRead.guid === unread ? lastRead.dimension : null);
  const pending = known ? null : unread;
  useEffect(() => {
    if (!pending) return;
    let live = true;
    void readAuthoringDimension({ guid: pending }, assetRegistry).then((dimension) => {
      if (live) setLastRead({ guid: pending, dimension });
    });
    return () => { live = false; };
  }, [assetRegistry, pending]);
  return known;
}
