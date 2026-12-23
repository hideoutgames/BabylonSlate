import { useCallback, useMemo, useRef, useState } from "react";
import type { ValuePickRequest, ValueRowEditors } from "./typed-value-rows";
import { useDataCatalog } from "./use-data-catalog";

/** The pick a typed value row asked for, which `ValueRowPickers` shows. */
export type ValuePicks = {
  pick: ValuePickRequest | null;
  close: () => void;
  onPick: (request: ValuePickRequest) => void;
  /**
   * One pick for a row several items share: `asks` are the items' own `onPick`s, and the choice goes to each inside
   * `batch`. A row that opens a picker of its own runs its first `onPick` only.
   */
  pickEach: (asks: ReadonlyArray<() => void>, batch: (apply: () => void) => void) => void;
};

export function useValuePicks(): ValuePicks {
  const [pick, setPick] = useState<ValuePickRequest | null>(null);
  const gathering = useRef<ValuePickRequest[] | null>(null);
  const close = useCallback(() => setPick(null), []);
  const onPick = useCallback((request: ValuePickRequest) => {
    if (gathering.current) gathering.current.push(request);
    else setPick(request);
  }, []);
  const pickEach = useCallback<ValuePicks["pickEach"]>((asks, batch) => {
    const requests: ValuePickRequest[] = [];
    gathering.current = requests;
    try {
      for (const ask of asks) {
        ask();
        if (requests.length === 0) return;
      }
    } finally {
      gathering.current = null;
    }
    const first = requests[0];
    if (first) setPick({ ...first, write: (value) => batch(() => requests.forEach((request) => request.write(value))) });
  }, []);
  return useMemo(() => ({ pick, close, onPick, pickEach }), [pick, close, onPick, pickEach]);
}

/** The project's types, assets and Classes for typed value rows, with the picks their Asset and Class rows ask for. */
export function useValueRowEditors(): { editors: ValueRowEditors; picks: ValuePicks } {
  const { schemas, enumMembers, pickerAssets, classEntries } = useDataCatalog();
  const picks = useValuePicks();
  const { onPick } = picks;
  const editors = useMemo((): ValueRowEditors => ({
    schemas,
    enumMembers,
    assetEntries: pickerAssets.map((asset) => ({ id: asset.guid, name: asset.name, type: asset.type, path: asset.path })),
    classEntries,
    onPick,
  }), [classEntries, enumMembers, onPick, pickerAssets, schemas]);
  return { editors, picks };
}
