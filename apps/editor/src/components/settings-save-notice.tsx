import { useCallback, useEffect, useState } from "react";
import { ENGINE_SETTINGS_SAVE_FAILED_EVENT, type AppSettingsSaveFailure } from "@haptic/vfs";
import { FloatingNotice, type FloatingNoticeContent } from "./floating-notice";

const noticeText = ({ reason, kept }: AppSettingsSaveFailure) =>
  kept
    ? `Settings could not be saved, so changes last only until Haptic closes: ${reason}`
    : `The settings change could not be saved: ${reason}`;

/** Says that a settings change made anywhere in the app (theme, news, Recently Used, Debug menu) was not stored. */
export function SettingsSaveNotice() {
  const [notice, setNotice] = useState<FloatingNoticeContent | null>(null);
  const dismiss = useCallback(() => setNotice(null), []);
  useEffect(() => {
    const onFailure = (event: Event) =>
      setNotice({ tone: "error", text: noticeText((event as CustomEvent<AppSettingsSaveFailure>).detail) });
    window.addEventListener(ENGINE_SETTINGS_SAVE_FAILED_EVENT, onFailure);
    return () => window.removeEventListener(ENGINE_SETTINGS_SAVE_FAILED_EVENT, onFailure);
  }, []);
  return notice ? <FloatingNotice notice={notice} onDismiss={dismiss} data-testid="settings-save-notice" /> : null;
}
