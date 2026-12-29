import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useId,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { SquareArrowOutUpRightIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";
import { cn } from "@haptic/ui/lib/utils";
import { PickerAssetGuidContext } from "./asset-thumbnail";

export type AssetOpenApi = {
  canOpen: (guid: string) => boolean;
  openAsset: (guid: string) => void;
};

const AssetOpenContext = createContext<AssetOpenApi | null>(null);

export function AssetOpenProvider({
  value,
  children,
}: {
  value: AssetOpenApi | null;
  children: ReactNode;
}) {
  return (
    <AssetOpenContext.Provider value={value}>
      {children}
    </AssetOpenContext.Provider>
  );
}

export function useAssetOpen(): AssetOpenApi | null {
  return useContext(AssetOpenContext);
}

function triggerTestId(children: ReactNode): string | undefined {
  const child = Children.count(children) === 1 ? Children.only(children) : null;
  if (!isValidElement(child)) return undefined;
  const testId = (child.props as { "data-testid"?: unknown })["data-testid"];
  return typeof testId === "string" && testId.length > 0 ? testId : undefined;
}

/**
 * The trigger with its picked asset in an element of its own, which describes Open Asset, and the trigger too when a
 * label names it: that name replaces the asset's.
 */
function describedTrigger(children: ReactNode, valueId: string): ReactNode {
  const child = Children.count(children) === 1 ? Children.only(children) : null;
  if (!isValidElement(child) || child.type !== Button) return null;
  const { id, "aria-label": label, "aria-describedby": describedBy, children: value } = child.props as ComponentProps<typeof Button>;
  return cloneElement(
    child as ReactElement<ComponentProps<typeof Button>>,
    id || label ? { "aria-describedby": describedBy ? `${valueId} ${describedBy}` : valueId } : {},
    <span id={valueId} className="contents">{value}</span>,
  );
}

/** Closed AssetPicker trigger plus a square Open Asset control when the guid can open a tab. */
export function AssetPickerControl({
  value,
  children,
}: {
  value?: string | null;
  children: ReactNode;
}) {
  const api = useAssetOpen();
  const guid = value?.trim() ?? "";
  const showOpen = Boolean(api && guid && api.canOpen(guid));
  const testId = triggerTestId(children);
  const valueId = useId();
  const trigger = describedTrigger(children, valueId);

  return (
    <div
      data-slot="asset-picker-control"
      className={cn(
        "grid min-w-0 items-stretch gap-1",
        // Open is as wide as the picker is tall: one chrome row, or a phone's 44px.
        showOpen
          ? "grid-cols-[minmax(0,1fr)_var(--chrome-row,28px)] max-md:pointer-coarse:grid-cols-[minmax(0,1fr)_var(--touch-target)]"
          : "grid-cols-[minmax(0,1fr)]",
      )}
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
        <PickerAssetGuidContext.Provider value={guid || null}>{trigger ?? children}</PickerAssetGuidContext.Provider>
      </div>
      {showOpen && api ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Open Asset"
                aria-describedby={trigger ? valueId : undefined}
                className="size-full text-muted-foreground"
                data-testid={testId ? `${testId}-open` : "asset-picker-open"}
                onClick={() => {
                  api.openAsset(guid);
                }}
              />
            }
          >
            <SquareArrowOutUpRightIcon />
          </TooltipTrigger>
          <TooltipContent>Open Asset</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
