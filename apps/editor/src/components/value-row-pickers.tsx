import { AssetPicker, ClassPicker, SceneActorPicker } from "@haptic/editor-kit";
import { variableAssetPickerAllowedTypes } from "../lib/graph-inspector";
import type { ValueRowEditors } from "../lib/typed-value-rows";
import type { ValuePicks } from "../lib/use-value-row-editors";

/** The Asset, Class and actor pickers that typed value rows (`typedValueRows`) open. */
export function ValueRowPickers({ editors, picks }: { editors: ValueRowEditors; picks: ValuePicks }) {
  const { pick, close } = picks;
  const constraint = pick?.constraint ?? "";
  const onOpenChange = (open: boolean) => {
    if (!open) close();
  };
  const onPick = (value: string | null) => {
    pick?.write(value ?? "");
    close();
  };
  return (
    <>
      <AssetPicker
        open={pick?.kind === "asset"}
        onOpenChange={onOpenChange}
        assets={pick?.kind === "asset" ? editors.assetEntries.map(({ id, ...asset }) => ({ guid: id, ...asset })) : []}
        allowedTypes={variableAssetPickerAllowedTypes(constraint)}
        allowNone
        title="Pick Asset"
        onPick={onPick}
        data-testid="value-asset-picker"
      />
      <ClassPicker
        open={pick?.kind === "class"}
        onOpenChange={onOpenChange}
        classes={pick?.kind === "class"
          ? editors.classEntries.filter((entry) => !constraint || entry.id === constraint || entry.ancestry?.includes(constraint))
          : []}
        createBaseClass={constraint || "Object"}
        allowNone
        title="Pick Class"
        onPick={onPick}
        data-testid="value-class-picker"
      />
      {editors.sceneActors ? (
        <SceneActorPicker
          open={pick?.kind === "actor"}
          onOpenChange={onOpenChange}
          actors={pick?.kind === "actor" ? editors.sceneActors(constraint || undefined) ?? [] : []}
          onPick={onPick}
          data-testid="value-actor-picker"
        />
      ) : null}
    </>
  );
}
