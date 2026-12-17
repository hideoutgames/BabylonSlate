import { FeatureTestCheckResume } from "../components/feature-test-check-resume";
import { Homepage } from "../components/homepage";
import { HomepageMobileAccountGate } from "../components/homepage-mobile-account-gate";
import { useDocumentActions, useEditorShellState } from "../context/document-context";
import { askProjectHolderToClose, projectCloseRequestsSupported, takeProjectFromSilentHolder } from "@haptic/vfs";

/** Desktop and iPad have one window per project, so only the web can have the project open in another tab. */
const askToClose = projectCloseRequestsSupported()
  ? (handle: { id: string }, onAsked: () => void) => askProjectHolderToClose(handle.id, { onAsked })
  : undefined;
const openHere = projectCloseRequestsSupported()
  ? (handle: { id: string }) => takeProjectFromSilentHolder(handle.id)
  : undefined;

export default function HomeRoute() {
  const {
    refreshTemplates,
    createEmptyProject,
    createFromTemplate,
    openProject,
    openListedProject,
    cloneProject,
    updateListedProject,
    removeListedProject,
    reconnectProject,
    keepRecovery,
    dismissRecovery,
  } = useDocumentActions();
  const {
    listedProjects,
    needsReconnect,
    recoveryAvailable,
    templates,
    homepageReady,
  } = useEditorShellState();
  return (
    <HomepageMobileAccountGate>
      <Homepage
        projects={listedProjects}
        dataReady={homepageReady}
        templates={templates.map((template) => ({
          id: template.id,
          name: template.name,
        }))}
        needsReconnect={needsReconnect}
        recoveryAvailable={recoveryAvailable}
        onCreateEmpty={createEmptyProject}
        onCreateFromTemplate={createFromTemplate}
        onOpenExternal={openProject}
        onOpenProject={openListedProject}
        onAskToClose={askToClose}
        onOpenHere={openHere}
        onCloneProject={cloneProject}
        onUpdateProject={updateListedProject}
        onRemoveFromList={removeListedProject}
        onReconnect={reconnectProject}
        onRecover={keepRecovery}
        onDismissRecovery={() => {
          // A failed clear keeps the journal, so the banner stays for a retry.
          dismissRecovery().catch((error: unknown) => console.error("[editor] could not discard the recovery journal", error));
        }}
        onSettingsChanged={refreshTemplates}
      />
      <FeatureTestCheckResume />
    </HomepageMobileAccountGate>
  );
}
