import { useEffect } from "react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { DocumentProvider } from "./context/document-context";
import { AppSettingsProvider } from "./context/app-settings-context";
import { EditorThemeProvider } from "./context/theme-context";
import { AppRoutes } from "./app-routes";
import { DiagnosticLogInstaller } from "./components/diagnostic-log-installer";
import { GlobalParameterDefaultsSync } from "./components/global-parameter-defaults-sync";
import { SettingsSaveNotice } from "./components/settings-save-notice";
import { keepKeyboardFocus } from "./lib/keep-keyboard-focus";

export default function App() {
  useEffect(() => keepKeyboardFocus(document), []);
  return (
    <TooltipProvider>
      <AppSettingsProvider>
        <DiagnosticLogInstaller />
        <SettingsSaveNotice />
        <EditorThemeProvider>
          <DocumentProvider>
            <GlobalParameterDefaultsSync />
            <AppRoutes />
          </DocumentProvider>
        </EditorThemeProvider>
      </AppSettingsProvider>
    </TooltipProvider>
  );
}
