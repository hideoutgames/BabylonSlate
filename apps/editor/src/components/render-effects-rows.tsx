import type { ReactNode } from "react";
import { LabelHint } from "@haptic/editor-kit";
import { FieldDescription, FieldLabel } from "@haptic/ui/components/field";
import { settingReset } from "../lib/setting-reset";
import { readEffect, type EffectsPath, type EffectsScope } from "./render-effects-scope";
import { SettingsField } from "./settings-field";

/** One Post-Processing row of Project Settings; a switch sits beside its label. */
export function EffectRow({
  scope,
  path,
  suffix,
  label,
  hint,
  toggle = false,
  dependent = false,
  disabled = false,
  note,
  write,
  children,
}: {
  scope: EffectsScope;
  path: EffectsPath;
  /** Id suffix after `project-effects-`, such as `bloom-threshold`. */
  suffix: string;
  label: string;
  /** The label's tooltip and the control's screen-reader description. */
  hint?: string;
  /** A switch row. */
  toggle?: boolean;
  /** Indented under the row that enables it. */
  dependent?: boolean;
  /** Has no effect now, such as a Scene Linear setting in Display Space. */
  disabled?: boolean;
  /** Live state the row must show, such as why the setting does not apply. */
  note?: string;
  /** Applies a value of the row's, with any change that goes with it. */
  write: (value: unknown) => void;
  children: (control: { id: string; disabled: boolean; describedBy?: string }) => ReactNode;
}) {
  const id = `project-effects-${suffix}`;
  const fieldLabel = <FieldLabel htmlFor={id}>{label}</FieldLabel>;
  const describedBy = [hint ? `${id}-description` : "", note ? `${id}-note` : ""].filter(Boolean).join(" ");
  return (
    <SettingsField name={label} orientation={toggle ? "horizontal" : undefined} dependent={dependent} disabled={disabled}
      reset={settingReset(readEffect(scope.value, path), readEffect(scope.defaults, path), write)}>
      {hint ? <LabelHint hint={hint}>{fieldLabel}</LabelHint> : fieldLabel}
      {children({ id, disabled, describedBy: describedBy || undefined })}
      {hint ? <FieldDescription id={`${id}-description`} className="sr-only">{hint}</FieldDescription> : null}
      {note ? <FieldDescription id={`${id}-note`} data-testid={`${id}-note`}>{note}</FieldDescription> : null}
    </SettingsField>
  );
}
