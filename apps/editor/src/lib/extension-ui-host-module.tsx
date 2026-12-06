/**
 * The `haptic:editor-ui` host module: React and the editor's own components for
 * extension property editors and node bodies, and its automatic JSX runtime
 * (`haptic:editor-ui/jsx-runtime`). The extension host imports this file only
 * when a linked editor bundle imports either, so React's editor components never
 * load for extensions that do not use them.
 */
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { useId, useMemo } from "react";
import {
  EXTENSION_UI_HOST_MODULE, EXTENSION_UI_JSX_RUNTIME_MODULE, type ExtensionJsonValue,
} from "@haptic/core";
import { normalizeExtensionFields, resolveExtensionFieldValues } from "@haptic/assets";
import {
  ColorField, EntryListEditor, LabelHint, NumericDragField, PropertyGrid, PropertySectionTitle,
} from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import { Checkbox } from "@haptic/ui/components/checkbox";
import { Input } from "@haptic/ui/components/input";
import { Label } from "@haptic/ui/components/label";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue,
} from "@haptic/ui/components/select";
import { Separator } from "@haptic/ui/components/separator";
import { Switch } from "@haptic/ui/components/switch";
import { Textarea } from "@haptic/ui/components/textarea";
import { ExtensionFieldList, useExtensionAssetPicker } from "../components/extension-fields";
import { resolvePluginIcon } from "./plugin-icons";

/** Props of `AssetField`: one asset reference with the editor's picker. */
export interface ExtensionAssetFieldProps {
  /** The asset's guid, or null for none. */
  value: string | null;
  onChange(value: string | null): void;
  /** Header types it accepts (`Texture`, `extension.<guid>.<id>`); empty or absent: any. */
  assetTypes?: readonly string[];
  /** The field's accessible name, also the picker's title. */
  label: string;
  disabled?: boolean;
}

/** An asset reference row with the editor's picker and Open Asset control. */
function AssetField({ value, onChange, assetTypes = [], label, disabled = false }: ExtensionAssetFieldProps) {
  const id = useId();
  const assets = useExtensionAssetPicker();
  return <>
    <PropertyGrid hideLabels density="compact" rows={[{
      id: `extension-ui-asset-${id}`, kind: "asset", label, value, disabled, placeholder: "None",
      ...(assetTypes.length ? { assetTypes } : {}),
      ...assets.identity(value),
      onPick: () => assets.pick({ title: `Pick ${label}`, assetTypes, onPick: onChange }),
      onChange,
    }]} />
    {assets.dialog}
  </>;
}

/** Props of `FieldList`: fields written as in `extension.json`, rendered by the editor. */
export interface ExtensionFieldListProps {
  /** Field declarations in the manifest schema; normalized once per array. */
  fields: readonly unknown[];
  values: Readonly<Record<string, ExtensionJsonValue>>;
  onChange(fieldId: string, value: ExtensionJsonValue): void;
  disabled?: boolean;
}

/** A field list bound to its extension, whose `custom` fields use that extension's property editors. */
function fieldListFor(extensionGuid: string) {
  return function FieldList({ fields, values, onChange, disabled = false }: ExtensionFieldListProps) {
    const id = useId();
    const normalized = useMemo(() => normalizeExtensionFields(fields), [fields]);
    return <ExtensionFieldList extensionGuid={extensionGuid} fields={normalized} values={resolveExtensionFieldValues(normalized, values)}
      onChange={onChange} idPrefix={`extension-ui-${id}`} disabled={disabled} />;
  };
}

/** Props of `Icon`: an icon key as manifests write them (`Puzzle`, `MessageSquare`). */
export interface ExtensionIconProps extends React.SVGProps<SVGSVGElement> {
  name: string;
}

/** A Lucide icon by key; nothing for an unknown key. */
function Icon({ name, ...props }: ExtensionIconProps) {
  const Glyph = resolvePluginIcon(name);
  return Glyph ? <Glyph aria-hidden="true" {...props} /> : null;
}

/**
 * The host modules one extension's editor bundle sees, keyed by specifier.
 * Frozen, so no extension can change what another one imports.
 */
export function extensionUiHostModules(extensionGuid: string): Readonly<Record<string, unknown>> {
  const ui = Object.freeze({
    React,
    // The JSX runtime falls back to createElement for a `key` after a spread.
    createElement: React.createElement,
    Fragment: React.Fragment,
    useState: React.useState,
    useEffect: React.useEffect,
    useMemo: React.useMemo,
    useCallback: React.useCallback,
    useRef: React.useRef,
    Button, Input, Textarea, Switch, Checkbox, Label, Badge, Separator,
    Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue,
    PropertyGrid, PropertySectionTitle, NumericDragField, ColorField, LabelHint, EntryListEditor,
    AssetField,
    FieldList: fieldListFor(extensionGuid),
    Icon,
  });
  return Object.freeze({
    [EXTENSION_UI_HOST_MODULE]: ui,
    [EXTENSION_UI_JSX_RUNTIME_MODULE]: Object.freeze({ ...jsxRuntime }),
  });
}
