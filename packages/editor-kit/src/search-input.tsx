import { forwardRef, type ComponentProps } from "react";
import { SearchIcon } from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { Input } from "@haptic/ui/components/input";
import { cn } from "@haptic/ui/lib/utils";

export interface SearchInputProps extends Omit<
  ComponentProps<"input">,
  "onChange" | "value"
> {
  value: string;
  onChange: (value: string) => void;
  "data-testid"?: string;
}

/** Text field led by a search glyph, with a trailing clear control when the query is non-empty. */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  function SearchInput(
    { value, onChange, className, "data-testid": testId, ...props },
    ref,
  ) {
    return (
      <div className="editor-search-input relative min-w-0 flex-1">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          // Without a label of its own, a search is named by what it searches.
          aria-label={props.id ? undefined : props.placeholder}
          {...props}
          ref={ref}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          // Room for the clear button only while it shows: a narrow field needs it for its placeholder.
          className={cn("pl-7", value ? "pr-8" : "pr-2.5", className)}
          data-testid={testId}
        />
        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="absolute top-1/2 right-1 -translate-y-1/2"
            aria-label="Clear search"
            data-testid={testId ? `${testId}-clear` : "search-clear"}
            onClick={() => onChange("")}
          >
            <span aria-hidden="true">×</span>
          </Button>
        ) : null}
      </div>
    );
  },
);
