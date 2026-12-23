import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";

type GalleryItem = { id: string; content: ReactNode };

/** Only the first rows stagger in; later cards appear as they scroll into view. */
const STAGGERED_ITEMS = 12;

/**
 * A native vertical scroller keeps touch inertia and browser gesture cancellation.
 * `data-scrolling` lets cards ignore the contact that stops momentum.
 */
export function HomepageGallery({
  items = [],
  sections,
  empty,
  label,
  layout = "large",
}: {
  items?: GalleryItem[];
  /** Instead of `items`: groups of them, each under its heading. */
  sections?: Array<{ label: string; items: GalleryItem[] }>;
  empty?: ReactNode;
  label: string;
  layout?: "large" | "small" | "list";
}) {
  const groups = (sections ?? [{ label: null, items }]).filter((group) => group.items.length > 0);
  const scroller = useRef<HTMLDivElement>(null);
  const touchCount = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearIdleTimer = useCallback(() => {
    if (idleTimer.current !== null) clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }, []);

  const settle = useCallback(() => {
    clearIdleTimer();
    if (touchCount.current) return;
    scroller.current?.removeAttribute("data-scrolling");
  }, [clearIdleTimer]);

  const scheduleSettle = useCallback(() => {
    clearIdleTimer();
    // scrollend owns browsers that support it; this also covers older WebViews.
    idleTimer.current = setTimeout(settle, 150);
  }, [clearIdleTimer, settle]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.addEventListener("scrollend", settle);
    return () => {
      element.removeEventListener("scrollend", settle);
      clearIdleTimer();
    };
  }, [clearIdleTimer, settle]);

  return (
    <div className="homepage-gallery" data-layout={layout}>
      <div
        ref={scroller}
        className="homepage-gallery-scroll"
        role="region"
        aria-label={label}
        tabIndex={groups.length ? 0 : -1}
        onScroll={(event) => {
          event.currentTarget.dataset.scrolling = "true";
          scheduleSettle();
        }}
        onTouchStartCapture={(event) => {
          touchCount.current = event.touches.length;
          clearIdleTimer();
        }}
        onTouchEndCapture={(event) => {
          touchCount.current = event.touches.length;
          if (
            !touchCount.current &&
            event.currentTarget.dataset.scrolling === "true"
          ) {
            scheduleSettle();
          }
        }}
        onTouchCancelCapture={() => {
          touchCount.current = 0;
          if (scroller.current?.dataset.scrolling === "true") scheduleSettle();
        }}
      >
        {groups.length
          ? groups.map((group) => (
              <Fragment key={group.label ?? "items"}>
                {group.label ? <h4 className="homepage-gallery-heading">{group.label}</h4> : null}
                <div className="homepage-gallery-grid">
                  {group.items.map((item, index) => (
                    <div
                      className="homepage-gallery-item"
                      key={item.id}
                      style={
                        {
                          "--item-index": Math.min(index, STAGGERED_ITEMS),
                        } as CSSProperties
                      }
                    >
                      {item.content}
                    </div>
                  ))}
                </div>
              </Fragment>
            ))
          : empty}
      </div>
    </div>
  );
}
