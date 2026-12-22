import type { KeyboardEvent, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@haptic/ui/components/card";
import { cn } from "@haptic/ui/lib/utils";
import { useHomepageCardTouch } from "./use-homepage-card-touch";

export function TemplateCardWell({
  imageUrl,
  children,
  className,
  testId = "template-card-well",
}: {
  imageUrl?: string;
  children?: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className={cn("homepage-card-well", className)}>
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          draggable={false}
          className="size-full object-cover"
        />
      ) : (
        children
      )}
    </div>
  );
}

export function TemplatePickCard({
  title,
  description,
  selected = false,
  action = false,
  disabled = false,
  testId,
  imageUrl,
  icon: Icon,
  className,
  onSelect,
}: {
  title: string;
  description?: string;
  selected?: boolean;
  /** An action among the templates (Add Template) rather than one of them. */
  action?: boolean;
  disabled?: boolean;
  testId: string;
  imageUrl?: string;
  icon: LucideIcon;
  className?: string;
  onSelect: () => void;
}) {
  const touch = useHomepageCardTouch(!disabled);
  const activate = () => {
    if (!disabled) onSelect();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activate();
    }
  };

  return (
    <Card
      size="sm"
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-pressed={action ? undefined : selected}
      aria-disabled={disabled || undefined}
      data-testid={testId}
      data-selected={selected ? "true" : "false"}
      data-action={action || undefined}
      className={cn(
        "homepage-template-card w-52 shrink-0 cursor-pointer gap-0 py-0",
        disabled && "cursor-default opacity-50",
        className,
      )}
      onPointerDown={touch.onPointerDown}
      onPointerEnter={touch.onPointerEnter}
      onClick={(event) => {
        if (touch.shouldActivate(event)) activate();
      }}
      onKeyDown={onKeyDown}
    >
      <TemplateCardWell imageUrl={imageUrl}>
        <Icon />
      </TemplateCardWell>
      <CardHeader className="gap-1 px-3 py-3">
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
    </Card>
  );
}
