import { useEffect, useLayoutEffect, useState } from "react";
import { rememberSettingsPlace, rememberedSettingsPlace, type SettingsPlace } from "../lib/settings-places";

/** How long the page's height must stand still before its scroll position counts as put back. */
const SETTLE_MS = 300;

/** What the user does to take over from a scroll position still being put back. */
const USER_INPUT = ["wheel", "pointerdown", "keydown"] as const;

interface SettingsPlaceOptions {
  open: boolean;
  /** Whose place this is (`settingsPlaceOwner`). */
  owner: string;
  /** Opens at the top of this page instead of the remembered place. */
  namedPage: string | undefined;
  firstPage: string;
  /** Search results replace the page; they are no place to return to. */
  searching: boolean;
  /** The page shows its real values, so only late content can still change its height. */
  ready: boolean;
}

/**
 * The page a Settings dialog shows, opening where it was left in this window.
 * The place is saved as it changes, so it holds however the dialog closes.
 */
export function useSettingsPlace({ open, owner, namedPage, firstPage, searching, ready }: SettingsPlaceOptions) {
  const [page, setPage] = useState(firstPage);
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  /** This opening of the dialog; `restoring` until its scroll position is back. Null while closed. */
  const [opening, setOpening] = useState<{ owner: string; restoring: SettingsPlace | null } | null>(null);
  const restoring = opening?.restoring ?? null;

  useEffect(() => {
    if (!open) {
      setOpening(null);
      return;
    }
    const place = (namedPage ? undefined : rememberedSettingsPlace(owner)) ?? { page: namedPage ?? firstPage, scrollTop: 0 };
    rememberSettingsPlace(owner, place);
    setPage(place.page);
    setOpening({ owner, restoring: place });
  }, [open, owner, namedPage, firstPage]);

  // Holds the position while the page fills in, before each paint, until its height settles or the user takes over.
  useLayoutEffect(() => {
    if (!restoring || !body) return;
    const finish = () => setOpening((current) => current && { ...current, restoring: null });
    if (searching || page !== restoring.page) {
      finish();
      return;
    }
    let settled: ReturnType<typeof setTimeout> | undefined;
    const putBack = () => {
      body.scrollTop = restoring.scrollTop;
      clearTimeout(settled);
      if (ready) settled = setTimeout(finish, SETTLE_MS);
    };
    const resize = new ResizeObserver(putBack);
    resize.observe(body.firstElementChild ?? body);
    putBack();
    const takeOver = () => {
      resize.disconnect();
      clearTimeout(settled);
      finish();
    };
    for (const type of USER_INPUT) window.addEventListener(type, takeOver, { capture: true, passive: true });
    return () => {
      resize.disconnect();
      clearTimeout(settled);
      for (const type of USER_INPUT) window.removeEventListener(type, takeOver, { capture: true });
    };
  }, [body, page, ready, restoring, searching]);

  useEffect(() => {
    if (!open || !opening || opening.restoring || !body || searching) return;
    const save = () => rememberSettingsPlace(opening.owner, { page, scrollTop: body.scrollTop });
    save();
    body.addEventListener("scroll", save, { passive: true });
    return () => body.removeEventListener("scroll", save);
  }, [body, open, opening, page, searching]);

  return { page, setPage, bodyRef: setBody };
}
