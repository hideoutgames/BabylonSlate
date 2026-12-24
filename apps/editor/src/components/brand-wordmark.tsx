import { useAppSettings } from "../context/app-settings-context";
import { brandWordmarkSrc } from "../lib/branding";
import { resolveEditorTheme, themeColorScheme } from "../lib/editor-themes";

/** The Haptic wordmark in the ink the application theme's background needs. Decorative: the name is text beside it. */
export function BrandWordmark({ className }: { className?: string }) {
  const { settings } = useAppSettings();
  const scheme = themeColorScheme(resolveEditorTheme(settings.editorTheme, settings.customEditorThemes).colors);
  return <img className={className} src={brandWordmarkSrc(scheme)} alt="" />;
}
