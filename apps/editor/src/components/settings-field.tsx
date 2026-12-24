import type { ComponentProps } from "react";
import { ResetButton } from "@haptic/editor-kit";
import { Field } from "@haptic/ui/components/field";
import { cn } from "@haptic/ui/lib/utils";
import type { SettingReset } from "../lib/setting-reset";

const CONTROL = "[role='switch'], [role='combobox'], input:not([aria-hidden='true']), textarea, button:not([data-settings-reset])";

/**
 * One row of Project or Engine Settings: its label, then its control. While the setting differs from its default,
 * Reset stands beside the control, as on an Inspector row; it takes no room, so the row never moves. While it follows
 * a value set elsewhere (`SettingReset.follows`), the row shows that value greyed and ready to edit, as a `PropertyRow`
 * that `inherits` does.
 */
export function SettingsField({
  name,
  reset,
  disabled = false,
  dependent = false,
  className,
  children,
  ...props
}: ComponentProps<typeof Field> & {
  /** The setting's label, for Reset's own. */
  name: string;
  /** Absent for a setting without a default, such as a repository. */
  reset?: SettingReset;
  /** The control is disabled, and with it Reset. */
  disabled?: boolean;
  /** Indented under the setting that enables it. */
  dependent?: boolean;
}) {
  const resettable = reset !== undefined && reset.changed && !disabled;
  return (
    <Field
      className={cn("settings-field", dependent && "settings-field-dependent", className)}
      data-disabled={disabled || undefined}
      data-changed={resettable || undefined}
      data-inherited={(reset?.follows && !reset.changed) || undefined}
      {...props}
    >
      {children}
      {resettable ? (
        <ResetButton
          name={reset.name ?? name}
          data-settings-reset=""
          onClick={(event) => {
            // Reset leaves with the change: after a key press, focus continues on the row's control.
            const row = event.currentTarget.parentElement;
            reset.restore();
            if (event.detail === 0) row?.querySelector<HTMLElement>(CONTROL)?.focus();
          }}
        />
      ) : null}
    </Field>
  );
}
