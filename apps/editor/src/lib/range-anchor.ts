import { useCallback, useRef } from "react";

/**
 * The row a tree's Shift ranges start from: the one last chosen without Shift, so ranges grow and shrink around it, or
 * the last selected one when that row is not selected any more (a pick in the viewport). Call it for every choice.
 */
export function useRangeAnchor(): (selected: readonly string[], chosen: string, range: boolean | undefined) => string | undefined {
  const anchor = useRef<string | undefined>(undefined);
  return useCallback((selected, chosen, range) => {
    const from = anchor.current !== undefined && selected.includes(anchor.current) ? anchor.current : selected[selected.length - 1];
    anchor.current = range ? from ?? chosen : chosen;
    return from;
  }, []);
}
