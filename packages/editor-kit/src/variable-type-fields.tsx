import {
  Field,
  FieldLabel,
} from "@haptic/ui/components/field";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@haptic/ui/components/toggle-group";
import { useEditorReadOnly } from "./editor-read-only";
import { ValueButton } from "./value-button";
import { PinTypePicker } from "./pin-type-picker";
import { PinShapeGlyph } from "./pin-shape-glyph";
import { ClassPicker, type ClassPickerEntry } from "./class-picker";
import { AssetPicker, type AssetPickerEntry } from "./asset-picker";
import { AssetPickerControl } from "./asset-picker-control";
import { Button } from "@haptic/ui/components/button";
import {
  classRowIdentity,
  selectedPickerIdentity,
  typeAssetRowIdentity,
} from "./picker-identity";
import { pinPickerKeepsTypeClassId } from "./pin-types";
import { useState } from "react";
import type { DelegateSignatureType } from "@haptic/core";
import {
  DelegateSignatureField,
  type DelegateSignatureEntry,
} from "./delegate-signature-field";

export type VariableContainer = "single" | "array" | "map";

export type VariableTypeFieldsValue = {
  typeId: string;
  typeClassId?: string;
  container: VariableContainer;
  keyTypeId?: string;
  keyTypeClassId?: string;
  /** Delegate types: the input types of the signature named by `typeClassId`. */
  signature?: readonly DelegateSignatureType[];
};

export type VariableTypeFieldsProps = {
  showType?: boolean;
  value: VariableTypeFieldsValue;
  onChange: (next: VariableTypeFieldsValue) => void;
  classEntries?: readonly ClassPickerEntry[];
  typeAssets?: readonly AssetPickerEntry[];
  /** Omitted accepts both record assets; schema editors can restrict their source. */
  structAssetType?: "Structure" | "DataDefinition";
  types?: readonly string[];
  /** Signatures a Delegate type can take; shown as a Signature field once Delegate is picked. */
  delegateSignatures?: readonly DelegateSignatureEntry[];
  "data-testid"?: string;
};

function needsClassType(typeId: string): boolean {
  return typeId === "object" || typeId === "class";
}

function needsTypeAsset(typeId: string): boolean {
  return typeId === "struct" || typeId === "enum";
}

/** Type picker, Map Key Type, then Single/Array/Map container. */
export function VariableTypeFields({
  showType = true,
  value,
  onChange,
  classEntries = [],
  typeAssets = [],
  structAssetType,
  types,
  delegateSignatures = [],
  "data-testid": testId = "variable-type-fields",
}: VariableTypeFieldsProps) {
  const readOnly = useEditorReadOnly();
  const [keyClassOpen, setKeyClassOpen] = useState(false);
  const structLabel = structAssetType === "DataDefinition" ? "Data Definition" : structAssetType ?? "Structure / Data Definition";
  const [keyAssetOpen, setKeyAssetOpen] = useState(false);
  const container = value.container === "array" || value.container === "map"
    ? value.container
    : "single";
  const keyTypeId = value.keyTypeId ?? "string";
  const keyClassId = value.keyTypeClassId?.trim() || (
    needsClassType(keyTypeId) ? "Object" : ""
  );
  const keyAsset = typeAssets.find((asset) => asset.guid === keyClassId);

  const commit = (patch: Partial<VariableTypeFieldsValue>) => {
    const next: VariableTypeFieldsValue = { ...value, ...patch };
    next.container = patch.container ?? container;
    // A Delegate starts with No Inputs; any other type has no signature.
    if (next.typeId !== "delegate") delete next.signature;
    else if (!next.signature) next.signature = [];
    onChange(next);
  };
  // A Map key compares by value; a delegate has none to compare.
  const keyTypes = types?.filter((type) => type !== "delegate");

  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      {showType ? <Field>
        <FieldLabel>Type</FieldLabel>
        <PinTypePicker
          types={types}
          labels={{ struct: structLabel }}
          value={value.typeId === "struct" && value.typeClassId === "engine:TagContainer" ? "tagContainer" : value.typeId}
          onChange={(typeId) => {
            if (typeId === "tagContainer") {
              commit({ typeId: "struct", typeClassId: "engine:TagContainer" });
              return;
            }
            const keep = pinPickerKeepsTypeClassId(value.typeId, typeId) && value.typeClassId !== "engine:TagContainer";
            commit({
              typeId,
              typeClassId: keep ? value.typeClassId : undefined,
            });
          }}
          data-testid="inspector-member-type"
        />
      </Field> : null}
      {value.typeId === "delegate" ? (
        <DelegateSignatureField
          entries={delegateSignatures}
          value={value}
          onChange={(signature) => commit(signature)}
          data-testid="inspector-member-signature"
        />
      ) : null}
      {container === "map" ? (
        <Field>
          <FieldLabel>Key Type</FieldLabel>
          <PinTypePicker
            types={keyTypes}
            labels={{ struct: structLabel }}
            value={keyTypeId === "struct" && keyClassId === "engine:TagContainer" ? "tagContainer" : keyTypeId}
            onChange={(nextKey) => {
              if (nextKey === "tagContainer") {
                commit({ keyTypeId: "struct", keyTypeClassId: "engine:TagContainer" });
                return;
              }
              const keep = pinPickerKeepsTypeClassId(keyTypeId, nextKey) && value.keyTypeClassId !== "engine:TagContainer";
              commit({
                keyTypeId: nextKey,
                keyTypeClassId: keep ? value.keyTypeClassId : undefined,
              });
            }}
            aria-label="Key Type"
            data-testid="inspector-member-key-type"
          />
        </Field>
      ) : null}
      {container === "map" && needsClassType(keyTypeId) ? (
        <Field>
          <FieldLabel>Key Class Type</FieldLabel>
          <ValueButton
            type="button"
            variant="outline"
            className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start pointer-coarse:min-h-[var(--touch-control)]"
            aria-label="Key Class Type"
            data-testid="inspector-member-key-class-type"
            disabled={readOnly}
            onClick={() => setKeyClassOpen(true)}
          >
            {selectedPickerIdentity(
              classRowIdentity(
                classEntries.find((entry) => entry.id === keyClassId),
                keyClassId,
              ),
            )}
          </ValueButton>
        </Field>
      ) : null}
      {container === "map" && needsTypeAsset(keyTypeId) ? (
        <Field>
          <FieldLabel>
            {keyTypeId === "enum" ? "Key Enum Type" : `Key ${structLabel} Type`}
          </FieldLabel>
          <AssetPickerControl value={keyClassId}>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start pointer-coarse:min-h-[var(--touch-control)]"
              aria-label={keyTypeId === "enum" ? "Key Enum Type" : `Key ${structLabel} Type`}
              data-testid="inspector-member-key-type-asset"
              disabled={readOnly}
              onClick={() => setKeyAssetOpen(true)}
            >
              {selectedPickerIdentity(
                typeAssetRowIdentity(keyAsset, keyClassId, keyTypeId === "enum" ? "Enum" : structAssetType ?? "Record"),
                "Pick Type",
              )}
            </Button>
          </AssetPickerControl>
        </Field>
      ) : null}
      <Field>
        <FieldLabel>Container</FieldLabel>
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={1}
          value={[container]}
          onValueChange={(next) => {
            const picked = next[0];
            if (picked !== "single" && picked !== "array" && picked !== "map") {
              return;
            }
            commit({
              container: picked,
              keyTypeId: picked === "map" ? (value.keyTypeId ?? "string") : undefined,
              keyTypeClassId: picked === "map" ? value.keyTypeClassId : undefined,
            });
          }}
          disabled={readOnly}
          aria-label="Container"
          data-testid="inspector-member-container"
        >
          <ToggleGroupItem value="single" data-testid="inspector-member-container-single">
            <PinShapeGlyph
              shape="circle"
              connected
              outlined={false}
              color="currentColor"
              size={8}
              data-icon="inline-start"
            />
            Single
          </ToggleGroupItem>
          <ToggleGroupItem value="array" data-testid="inspector-member-container-array">
            <PinShapeGlyph
              shape="list"
              connected
              className="size-3.5"
              data-icon="inline-start"
            />
            Array
          </ToggleGroupItem>
          <ToggleGroupItem value="map" data-testid="inspector-member-container-map">
            <PinShapeGlyph
              shape="map"
              connected
              className="size-3.5"
              data-icon="inline-start"
            />
            Map
          </ToggleGroupItem>
        </ToggleGroup>
      </Field>
      {container === "map" ? (
        <>
          <ClassPicker
            open={keyClassOpen}
            onOpenChange={setKeyClassOpen}
            classes={[...classEntries]}
            allowNone={false}
            title="Pick Key Class Type"
            onPick={(classId) => {
              if (!classId) return;
              commit({ keyTypeClassId: classId });
              setKeyClassOpen(false);
            }}
            data-testid="inspector-member-key-class-picker"
          />
          <AssetPicker
            open={keyAssetOpen}
            onOpenChange={setKeyAssetOpen}
            assets={[...typeAssets]}
            allowedTypes={keyTypeId === "enum" ? ["Enum"] : structAssetType ? [structAssetType] : ["Structure", "DataDefinition"]}
            allowNone
            title={keyTypeId === "enum" ? "Pick Key Enum Type" : `Pick Key ${structLabel} Type`}
            onPick={(guid) => {
              commit({ keyTypeClassId: guid ?? undefined });
              setKeyAssetOpen(false);
            }}
            data-testid="inspector-member-key-type-asset-picker"
          />
        </>
      ) : null}
    </div>
  );
}
