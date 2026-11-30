import { useId, useState } from "react";
import { LabelHint, NumberField } from "@haptic/editor-kit";
import {
  MSDF_ATLAS_SIZES,
  MSDF_DISTANCE_RANGE_RANGE,
  MSDF_GLYPH_SIZE_RANGE,
  MSDF_PADDING_RANGE,
  normalizeMsdfAtlasOptions,
  type MsdfAtlasOptions,
  type MsdfCharsetPreset,
} from "@haptic/assets/msdf-atlas-options";
import { Alert, AlertDescription } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@haptic/ui/components/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";

const CHARSET_ITEMS: ReadonlyArray<{ value: MsdfCharsetPreset; label: string }> = [
  { value: "basicLatin", label: "Basic Latin" },
  { value: "latinExtended", label: "Latin Extended" },
  { value: "allGlyphs", label: "All Glyphs In Font" },
  { value: "custom", label: "Custom" },
];

const ROW = "grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3";

/** The options of one generation: the Font editor's and the Content Browser's **Generate MSDF Atlas…**. */
export function MsdfAtlasOptionsDialog({
  regenerate,
  initial,
  onOpenChange,
  onGenerate,
}: {
  /** The Font has an atlas already: generating replaces it. */
  regenerate: boolean;
  initial: MsdfAtlasOptions;
  onOpenChange: (open: boolean) => void;
  onGenerate: (options: MsdfAtlasOptions) => void;
}) {
  const id = useId();
  const [options, setOptions] = useState(initial);
  const update = (patch: Partial<MsdfAtlasOptions>) => setOptions((current) => ({ ...current, ...patch }));
  const customEmpty = options.charset === "custom" && !options.customCharacters.trim();
  const generate = () => {
    if (customEmpty) return;
    onGenerate(normalizeMsdfAtlasOptions(options));
  };
  const title = regenerate ? "Regenerate MSDF Atlas" : "Generate MSDF Atlas";
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="msdf-atlas-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <FieldGroup className="gap-3">
          <Field className={ROW}>
            <LabelHint hint="Characters the font lacks are skipped and listed when the atlas is done.">
              <FieldLabel htmlFor={`${id}-charset`}>Characters</FieldLabel>
            </LabelHint>
            <Select items={CHARSET_ITEMS} value={options.charset} onValueChange={(value) => update({ charset: value as MsdfCharsetPreset })}>
              <SelectTrigger id={`${id}-charset`} size="sm" className="w-full" data-testid="msdf-atlas-charset">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {CHARSET_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {options.charset === "custom" ? (
            <Field className={ROW} data-invalid={customEmpty || undefined}>
              <FieldLabel htmlFor={`${id}-custom`}>Custom Characters</FieldLabel>
              <div className="grid gap-1">
                <Input
                  id={`${id}-custom`}
                  className="h-7"
                  value={options.customCharacters}
                  aria-invalid={customEmpty || undefined}
                  data-testid="msdf-atlas-custom-characters"
                  onChange={(event) => update({ customCharacters: event.target.value })}
                />
                {customEmpty ? <FieldError>Enter the characters to include.</FieldError> : null}
              </div>
            </Field>
          ) : null}
          {options.charset === "allGlyphs" ? (
            <Alert data-testid="msdf-atlas-all-glyphs-warning">
              <AlertDescription>Every glyph of a large font can need a large atlas and take a while to generate.</AlertDescription>
            </Alert>
          ) : null}
          <Field className={ROW}>
            <LabelHint hint="Pixels per em the glyphs are drawn at. Larger keeps finer detail and needs more atlas space.">
              <FieldLabel htmlFor={`${id}-size`}>Glyph Size</FieldLabel>
            </LabelHint>
            <NumberField
              id={`${id}-size`}
              className="h-7"
              integer
              unit="px"
              min={MSDF_GLYPH_SIZE_RANGE.min}
              max={MSDF_GLYPH_SIZE_RANGE.max}
              value={options.glyphSize}
              data-testid="msdf-atlas-glyph-size"
              onChange={(glyphSize) => update({ glyphSize })}
              onEnter={generate}
            />
          </Field>
          <Field className={ROW}>
            <LabelHint hint="How far the distance field reaches past each edge. Wider ranges allow thicker outlines.">
              <FieldLabel htmlFor={`${id}-range`}>Distance Range</FieldLabel>
            </LabelHint>
            <NumberField
              id={`${id}-range`}
              className="h-7"
              integer
              unit="px"
              min={MSDF_DISTANCE_RANGE_RANGE.min}
              max={MSDF_DISTANCE_RANGE_RANGE.max}
              value={options.distanceRange}
              data-testid="msdf-atlas-distance-range"
              onChange={(distanceRange) => update({ distanceRange })}
              onEnter={generate}
            />
          </Field>
          <Field className={ROW}>
            <FieldLabel htmlFor={`${id}-padding`}>Padding</FieldLabel>
            <NumberField
              id={`${id}-padding`}
              className="h-7"
              integer
              unit="px"
              min={MSDF_PADDING_RANGE.min}
              max={MSDF_PADDING_RANGE.max}
              value={options.padding}
              data-testid="msdf-atlas-padding"
              onChange={(padding) => update({ padding })}
              onEnter={generate}
            />
          </Field>
          <Field className={ROW}>
            <LabelHint hint="The atlas is one page: when the glyphs do not fit, choose fewer characters or a smaller Glyph Size.">
              <FieldLabel htmlFor={`${id}-max`}>Maximum Atlas Size</FieldLabel>
            </LabelHint>
            <Select
              items={MSDF_ATLAS_SIZES.map((size) => ({ value: String(size), label: `${size} × ${size}` }))}
              value={String(options.maxAtlasSize)}
              onValueChange={(value) => update({ maxAtlasSize: Number(value) })}
            >
              <SelectTrigger id={`${id}-max`} size="sm" className="w-full" data-testid="msdf-atlas-max-size">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {MSDF_ATLAS_SIZES.map((size) => <SelectItem key={size} value={String(size)}>{`${size} × ${size}`}</SelectItem>)}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" size="sm" disabled={customEmpty} data-testid="msdf-atlas-generate" onClick={generate}>
            {regenerate ? "Regenerate" : "Generate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
