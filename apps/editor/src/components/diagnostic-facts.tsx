import { PropertySectionTitle, SelectableText } from "@haptic/editor-kit";
import { cn } from "@haptic/ui/lib/utils";
import type { Fact } from "../lib/recorded-facts";

/** Read-only recorded values as selectable label and value rows rather than disabled inputs. */
export function Facts({ title, aside, facts, columns = 1 }: { title: string; aside?: string; facts: readonly Fact[]; columns?: 1 | 3 }) {
  return <section className="flex min-w-0 flex-col" aria-label={title}>
    <PropertySectionTitle aside={aside ? <span className="font-normal text-muted-foreground">{aside}</span> : undefined}>{title}</PropertySectionTitle>
    <dl className={cn("grid gap-x-6 px-2 pb-1.5 text-xs", columns === 3 && "@2xl/play-panel:grid-cols-2 @5xl/play-panel:grid-cols-3")}>
      {facts.map(({ label, value }) => <div key={label} className="flex min-h-6 min-w-0 items-baseline justify-between gap-3 py-0.5">
        <dt className="shrink-0 text-muted-foreground">{label}</dt>
        <dd className="min-w-0 text-right break-words tabular-nums"><SelectableText>{value}</SelectableText></dd>
      </div>)}
    </dl>
  </section>;
}
