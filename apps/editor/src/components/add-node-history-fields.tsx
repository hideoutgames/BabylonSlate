import { useEffect, useState } from "react";
import { getAddNodeHistory } from "@haptic/graph-ui";
import { Button } from "@haptic/ui/components/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@haptic/ui/components/field";
import { LabelHint } from "@haptic/editor-kit";
import { Switch } from "@haptic/ui/components/switch";
import type { SettingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

/**
 * Engine Settings > Graph: the Add Node History switch and its separate Clear
 * action. Turning history off keeps what is saved; only Clear deletes it.
 */
export function AddNodeHistoryFields({
  enabled,
  onEnabledChange,
  reset,
}: {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  reset: SettingReset;
}) {
  const [empty, setEmpty] = useState(true);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let live = true;
    const history = getAddNodeHistory();
    void history.load().then(() => {
      if (live) setEmpty(history.isEmpty());
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <>
      <SettingsField name="Add Node History" orientation="horizontal" reset={reset}>
        <LabelHint hint="Nodes you add often are listed first, from a pin and under Suggested. Turning this off keeps the saved history.">
          <FieldLabel htmlFor="setting-graph-add-node-history">
            Add Node History
          </FieldLabel>
        </LabelHint>
        <Switch
          id="setting-graph-add-node-history"
          data-testid="setting-graph-add-node-history"
          checked={enabled}
          onCheckedChange={(checked) => onEnabledChange(checked === true)}
        />
      </SettingsField>
      <Field orientation="horizontal" className="settings-field justify-between">
        <FieldDescription>
          Forgets every node Add Node learned on this device.
        </FieldDescription>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={empty}
          data-testid="setting-graph-add-node-history-clear"
          onClick={() => setConfirming(true)}
        >
          Clear Add Node History
        </Button>
      </Field>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear Add Node History</AlertDialogTitle>
            <AlertDialogDescription>
              Add Node returns to its default order for every pin. This cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="setting-graph-add-node-history-clear-confirm"
              onClick={() => {
                setConfirming(false);
                setEmpty(true);
                void getAddNodeHistory().clear();
              }}
            >
              Clear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
