import {
  collisionResponseTo,
  setCollisionResponse,
  type CollisionResponse,
} from "@haptic/core";
import { cn } from "@haptic/ui/lib/utils";
import { MIXED_VALUES_LABEL } from "./numeric-expression";

export interface CollisionResponsesValue {
  /** Layers blocked. */
  mask: number;
  /** Layers overlapped. */
  overlapMask: number;
}

export interface CollisionResponsesFieldProps {
  /** Collision layer names, bit 0 first. */
  layers: readonly string[];
  value: CollisionResponsesValue;
  onChange: (next: CollisionResponsesValue) => void;
  /** Multi-selection: takes an edit as the layers it sets instead of `onChange`, so each item keeps its other layers. */
  onLayersChange?: (layers: readonly number[], response: CollisionResponse) => void;
  /** Multi-selection: layers whose response differs between items; they show none checked. */
  mixedLayers?: readonly boolean[];
  disabled?: boolean;
  "data-testid"?: string;
}

const RESPONSES: readonly { value: CollisionResponse; label: string }[] = [
  { value: "ignore", label: "Ignore" },
  { value: "overlap", label: "Overlap" },
  { value: "block", label: "Block" },
];

/** In a narrow panel the three choices need its whole width, so a layer's name takes a line above them. */
const NARROW_ROW = "@max-[14rem]/property-grid:grid @max-[14rem]/property-grid:grid-cols-3";
const NARROW_SECTION = "@max-[14rem]/property-grid:block";

/** `value` with every layer of `layers` (by index) set to `response`. */
export function setCollisionResponses(
  value: CollisionResponsesValue,
  layers: readonly number[],
  response: CollisionResponse,
): CollisionResponsesValue {
  return layers.reduce<CollisionResponsesValue>((next, index) => setCollisionResponse(next, index, response), value);
}

/**
 * Ignore / Overlap / Block per collision layer (Unreal's Collision
 * Responses): one radio row per layer, a header row that sets every layer.
 */
export function CollisionResponsesField({
  layers,
  value,
  onChange,
  onLayersChange,
  mixedLayers,
  disabled,
  "data-testid": testId = "collision-responses",
}: CollisionResponsesFieldProps) {
  const setLayers = (indices: readonly number[], response: CollisionResponse) => {
    if (onLayersChange) onLayersChange(indices, response);
    else onChange(setCollisionResponses(value, indices, response));
  };
  return (
    <table className={cn("w-full border-separate border-spacing-0 text-xs", NARROW_SECTION)} data-testid={testId} aria-label="Collision Responses">
      <thead className={NARROW_SECTION}>
        <tr className={NARROW_ROW}>
          <th scope="col" className="sr-only">Layer</th>
          {RESPONSES.map((response) => (
            <th key={response.value} scope="col" className="w-14 p-0 text-center font-normal @max-[14rem]/property-grid:w-auto">
              <button
                type="button"
                disabled={disabled}
                className="min-h-[calc(1rem*var(--density-scale,1))] rounded px-1 @max-[14rem]/property-grid:px-0 text-muted-foreground hover:text-foreground disabled:pointer-events-none"
                aria-label={`Set All Layers to ${response.label}`}
                data-testid={`${testId}-all-${response.value}`}
                onClick={() => setLayers(layers.map((_, index) => index), response.value)}
              >
                {response.label}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody className={NARROW_SECTION}>
        {layers.map((layer, index) => {
          const mixed = mixedLayers?.[index] === true;
          const current = mixed ? null : collisionResponseTo(value, (1 << index) >>> 0);
          return (
            <tr key={layer} className={NARROW_ROW} role="radiogroup" aria-label={`${layer} Response`} title={mixed ? MIXED_VALUES_LABEL : undefined}>
              <th scope="row" className="max-w-0 truncate py-0.5 pr-2 text-left font-normal text-foreground @max-[14rem]/property-grid:col-span-full @max-[14rem]/property-grid:max-w-none">{layer}</th>
              {RESPONSES.map((response) => {
                const checked = current === response.value;
                return (
                  <td key={response.value} className="p-0 text-center">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      aria-label={`${layer} ${response.label}`}
                      disabled={disabled}
                      data-testid={`${testId}-${index}-${response.value}`}
                      className="inline-flex size-6 items-center justify-center rounded-full disabled:opacity-50 pointer-coarse:size-[calc(var(--touch-control)-4px)]"
                      onClick={() => setLayers([index], response.value)}
                    >
                      <span
                        className={cn(
                          "size-3 rounded-full border border-input",
                          checked && "border-[4px] border-primary",
                        )}
                      />
                    </button>
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
