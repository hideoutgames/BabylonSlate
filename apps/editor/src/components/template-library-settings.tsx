import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { pickImportFiles } from "@haptic/vfs";
import { Button } from "@haptic/ui/components/button";
import {
  FieldDescription,
  FieldError,
} from "@haptic/ui/components/field";
import { useDebugMode } from "../context/app-settings-context";
import { useDocumentActions, useEditorShellState } from "../context/document-context";
import { importTemplateArchive } from "../services/template-service";
import { homepageTemplates } from "./homepage-template-browser";
import { SettingsSection } from "./settings-section";

/** The launcher and Engine Settings edit the same installed template library. */
export function TemplateLibrarySettings() {
  const { refreshTemplates } = useDocumentActions();
  const { templates } = useEditorShellState();
  // The built-in starters the project creator lists, in its order.
  const builtInNames = homepageTemplates([], { debugMode: useDebugMode() }).map((template) => template.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const importTemplate = async () => {
    setBusy(true);
    setError(null);
    try {
      const files = await pickImportFiles({
        accept: ".zip",
        multiple: false,
        maxTotalBytes: 50 * 1024 * 1024,
      });
      if (!files[0]) return;
      await importTemplateArchive(files[0].name, files[0].bytes);
      await refreshTemplates();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsSection id="library" title="Template Library">
      <div className="settings-row flex flex-col gap-2">
      <FieldDescription>
        Shown in the project creator. Add an exported Haptic project to create one.
      </FieldDescription>
      <div className="divide-y rounded-lg border px-3">
        {builtInNames.map((name) => (
          <div
            key={name}
            className="flex min-h-[var(--chrome-row,28px)] items-center justify-between gap-3 text-sm pointer-coarse:min-h-[var(--touch-control)]"
          >
            <span>{name}</span>
            <span className="text-xs text-muted-foreground">Built-in</span>
          </div>
        ))}
        {templates.map((template) => (
          <div key={template.id} className="flex min-h-[var(--chrome-row,28px)] items-center text-sm pointer-coarse:min-h-[var(--touch-control)]">
            {template.name}
          </div>
        ))}
      </div>
      <Button
        variant="outline"
        className="self-start"
        disabled={busy}
        onClick={() => void importTemplate()}
      >
        <PlusIcon />
        Add Template
      </Button>
      {error && <FieldError>{error}</FieldError>}
      </div>
    </SettingsSection>
  );
}
