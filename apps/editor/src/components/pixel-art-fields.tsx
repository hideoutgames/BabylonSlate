import {
  PIXEL_ART_LIMITS,
  normalizePixelArtSettings,
  resolvePixelArtSettings,
  type PixelArtOverrides,
  type PixelArtSettings,
  type PixelArtStyle,
} from "@haptic/core";
import { ColorField, LabelHint, NumberField, type PropertyRow } from "@haptic/editor-kit";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { Switch } from "@haptic/ui/components/switch";
import {
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@haptic/ui/components/field";
import { settingOverrideRow, withoutOverride, type SettingControl } from "../lib/override-row";
import { settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

const PIXEL_ART_DEFAULTS = normalizePixelArtSettings(undefined);

const switchKeys = ["enabled", "outlinesEnabled", "outlineDistanceFadeEnabled"] as const;
const isSwitch = (key: keyof PixelArtSettings): key is (typeof switchKeys)[number] => (switchKeys as readonly string[]).includes(key);

const styleLabels: Readonly<Record<PixelArtStyle, string>> = { screen: "Fixed to Screen", world: "Fixed to World" };

function pixelArtControl(key: keyof PixelArtSettings): SettingControl {
  if (isSwitch(key)) return { kind: "toggle" };
  if (key === "style") return { kind: "select", options: styleLabels };
  if (key === "outlineColor") return { kind: "color" };
  return {
    kind: "number",
    limits: PIXEL_ART_LIMITS[key],
    step: key === "outlineSurfaceTint" ? 0.01 : 1,
    // The picture's height sizes the world's render targets: applied when the edit ends.
    rebuilds: key === "height",
  };
}

/** `hint` is the label's tooltip and the control's screen-reader description. */
const fields: {
  key: keyof PixelArtSettings;
  label: string;
  hint: string;
}[] = [
  {
    key: "enabled",
    label: "Pixel Art",
    hint: "Draws the world as few, large, hard pixels. Scene Layers stay at the screen's resolution.",
  },
  {
    key: "style",
    label: "Pixel Style",
    hint: "Fixed to World keeps an object's pixels while the camera moves, so its edges hold still.",
  },
  {
    key: "height",
    label: "Picture Height",
    hint: "Game pixels down the picture. A game pixel is the nearest whole number of screen pixels.",
  },
  {
    key: "outlinesEnabled",
    label: "Outlines",
    hint: "Hard outlines around scene geometry, in whole game pixels. They take the place of CEL outlines.",
  },
  {
    key: "outlineColor",
    label: "Outline Color",
    hint: "Default silhouette color. Outline components use their own.",
  },
  {
    key: "outlineWidth",
    label: "Outline Width",
    hint: "Default silhouette width in game pixels.",
  },
  {
    key: "outlineSurfaceTint",
    label: "Outline Surface Tint",
    hint: "How much of the outlined surface's own color the line takes. Zero draws the Outline Color.",
  },
  {
    key: "outlineDistanceFadeEnabled",
    label: "Outline Distance Fade",
    hint: "Fades outlines out with distance: a line cannot get thinner than a game pixel.",
  },
  {
    key: "outlineFadeStart",
    label: "Outline Fade Start",
    hint: "Camera distance in world units where outlines begin to fade.",
  },
  {
    key: "outlineFadeEnd",
    label: "Outline Fade End",
    hint: "Camera distance in world units where outlines are gone. Must be greater than Fade Start.",
  },
];

/**
 * Whether a row has no effect with the settings beside it: the picture's height and the outlines without Pixel Art, an
 * outline's look without Outlines, and the fade's distances without Outline Distance Fade.
 */
function idle(key: keyof PixelArtSettings, settings: PixelArtSettings): boolean {
  if (key === "enabled") return false;
  if (!settings.enabled) return true;
  if (key === "style" || key === "height" || key === "outlinesEnabled") return false;
  if (!settings.outlinesEnabled) return true;
  return (key === "outlineFadeStart" || key === "outlineFadeEnd") && !settings.outlineDistanceFadeEnabled;
}

/** Every row label and hint, for the Scene Inspector's property filter. */
export const PIXEL_ART_SEARCH_TEXT = fields.flatMap(({ label, hint }) => [label, hint]).join(" ");

type Props = {
  project: PixelArtSettings;
  onChange: (value: PixelArtSettings) => void;
  hideTitle?: boolean;
};

/** The project's Pixel Art look (Project Settings → Rendering). */
export function PixelArtFields({ project, onChange, hideTitle = false }: Props) {
  const patch = (key: keyof PixelArtSettings, value: PixelArtSettings[keyof PixelArtSettings]) =>
    onChange({ ...project, [key]: value });
  return (
    <FieldSet data-testid="project-pixel-art-settings">
      <FieldLegend className={hideTitle ? "sr-only" : undefined}>Pixel Art</FieldLegend>
      <FieldGroup className="gap-2">
        {fields.map(({ key, label, hint }) => {
          const id = `project-pixel-art-${key}`;
          const control = pixelArtControl(key);
          const value = project[key];
          const describedBy = `${id}-description`;
          const disabled = idle(key, project);
          return (
            <SettingsField key={key} name={label} disabled={disabled}
              reset={settingReset<PixelArtSettings[keyof PixelArtSettings]>(value, PIXEL_ART_DEFAULTS[key], (next) => patch(key, next))}>
              <LabelHint hint={hint}><FieldLabel htmlFor={id}>{label}</FieldLabel></LabelHint>
              {control.kind === "toggle" ? (
                <Switch
                  id={id}
                  data-testid={id}
                  aria-describedby={describedBy}
                  checked={value === true}
                  disabled={disabled}
                  onCheckedChange={(next) => patch(key, next)}
                />
              ) : control.kind === "select" ? (
                <Select value={project.style} disabled={disabled} onValueChange={(next) => { if (next === "screen" || next === "world") patch(key, next); }}>
                  <SelectTrigger id={id} data-testid={id} aria-describedby={describedBy}>
                    <SelectValue>{styleLabels[project.style]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {Object.entries(styleLabels).map(([option, name]) => <SelectItem key={option} value={option}>{name}</SelectItem>)}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : control.kind === "color" ? (
                <ColorField
                  id={id}
                  aria-label={label}
                  value={project.outlineColor}
                  disabled={disabled}
                  onChange={(next) => patch(key, next)}
                />
              ) : control.kind === "number" ? (
                <NumberField
                  id={id}
                  data-testid={id}
                  aria-describedby={describedBy}
                  value={Number(value)}
                  min={control.limits[0]}
                  max={control.limits[1]}
                  step={control.step}
                  commitOnEnd={control.rebuilds}
                  disabled={disabled}
                  onChange={(next) => patch(key, next)}
                />
              ) : null}
              <FieldDescription id={describedBy} className="sr-only">{hint}</FieldDescription>
            </SettingsField>
          );
        })}
      </FieldGroup>
    </FieldSet>
  );
}

/** A Scene's Pixel Art look over the project's. */
export function pixelArtOverrideRows({ project, overrides, onChange }: {
  project: PixelArtSettings;
  overrides: PixelArtOverrides;
  onChange: (overrides: PixelArtOverrides) => void;
}): PropertyRow[] {
  const effective = resolvePixelArtSettings(project, overrides);
  return fields.map(({ key, label, hint }) => settingOverrideRow({
    id: `scene-pixel-art-${key}`, label, hint, control: pixelArtControl(key), disabled: idle(key, effective),
    value: effective[key], inherited: project[key], overridden: Object.hasOwn(overrides, key),
    write: (value) => onChange({ ...overrides, [key]: value }),
    reset: () => onChange(withoutOverride(overrides, key)),
  }));
}
