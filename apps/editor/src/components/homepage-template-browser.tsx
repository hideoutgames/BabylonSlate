import { holdsSearchWords, searchWords } from "@haptic/core";
import { useMemo, useState } from "react";
import {
  ArrowUpDownIcon,
  BoxIcon,
  FileIcon,
  FlaskConicalIcon,
  Grid2x2Icon,
  LayoutTemplateIcon,
  PlusIcon,
} from "lucide-react";
import { SearchInput } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { HomepageGallery } from "./homepage-gallery";
import { useDebugMode } from "../context/app-settings-context";
import { TemplatePickCard } from "./homepage-template-card";

export type HomepageTemplate = { id: string; name: string; imageUrl?: string };
const usageKey = "haptic:template-usage";
function readUsage(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(usageKey) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}
export function recordTemplateUse(id: string) {
  try {
    const usage = readUsage();
    usage[id] = (Number(usage[id]) || 0) + 1;
    localStorage.setItem(usageKey, JSON.stringify(usage));
  } catch {
    /* Optional preference. */
  }
}
/** Built-in starters listed only in the Debug Mode Engine Setting. */
const DEBUG_STARTERS = new Set(["feature-test"]);

export function homepageTemplates(templates: HomepageTemplate[], options: { debugMode?: boolean } = {}) {
  return [
    {
      id: "blank",
      name: "Blank",
      description: "Empty Project",
      icon: FileIcon,
      imageUrl: undefined,
    },
    {
      id: "empty",
      name: "Basic 3D",
      description: "Starter 3D Scene",
      icon: BoxIcon,
      imageUrl: undefined,
    },
    {
      id: "2d",
      name: "Basic 2D",
      description: "Starter 2D Scene",
      icon: Grid2x2Icon,
      imageUrl: undefined,
    },
    {
      id: "feature-test",
      name: "Feature Test",
      description: "Every Engine Feature",
      icon: FlaskConicalIcon,
      imageUrl: undefined,
    },
    ...templates.map((template) => ({
      ...template,
      id: `template:${template.id}`,
      description: "Installed Template",
      icon: LayoutTemplateIcon,
    })),
  ].filter((template) => options.debugMode || !DEBUG_STARTERS.has(template.id));
}

/** Templates the user added, as opposed to the starters Haptic brings. */
export function isInstalledTemplate(id: string) {
  return id.startsWith("template:");
}

export function HomepageTemplateBrowser({
  templates,
  selected,
  disabled,
  onSelect,
  onImport,
  composing = false,
}: {
  templates: HomepageTemplate[];
  selected?: string;
  disabled?: boolean;
  onSelect: (id: string) => void;
  onImport?: () => void;
  composing?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("frequent");
  const [usage] = useState(readUsage);
  const debugMode = useDebugMode();
  const all = useMemo(() => homepageTemplates(templates, { debugMode }), [templates, debugMode]);
  const choices = useMemo(() => {
    const words = searchWords(search);
    const filtered = all.filter((template) => holdsSearchWords(template.name.toLowerCase(), words));
    return filtered.sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : (Number(usage[b.id]) || 0) - (Number(usage[a.id]) || 0),
    );
  }, [all, search, sort, usage]);
  const searchField = (
    <SearchInput
      value={search}
      onChange={setSearch}
      placeholder="Search Templates…"
      aria-label="Search Templates"
      data-testid="homepage-template-search"
    />
  );
  const sortMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant={composing ? "ghost" : "outline"}
            size="sm"
            aria-label="Sort Templates"
          />
        }
      >
        <ArrowUpDownIcon data-icon="inline-start" />
        <span className="homepage-optional-label">
          {composing ? (sort === "name" ? "Name A-Z" : "Most Used") : "Sort"}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="homepage-theme" align="end">
        <DropdownMenuGroup>
          <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
            <DropdownMenuRadioItem closeOnClick value="frequent">
              Most Used
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem closeOnClick value="name">
              Name A-Z
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const card = (choice: (typeof choices)[number]) => ({
    id: choice.id,
    content: (
      <TemplatePickCard
        title={choice.name}
        description={choice.description}
        icon={choice.icon}
        imageUrl={choice.imageUrl}
        selected={choice.id === selected}
        disabled={disabled}
        testId={
          composing
            ? `create-project-${choice.id}`
            : `homepage-start-${choice.id}`
        }
        onSelect={() => onSelect(choice.id)}
      />
    ),
  });
  const empty = (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No Templates Found</EmptyTitle>
      </EmptyHeader>
    </Empty>
  );

  if (composing) {
    const addTemplate = onImport && !search.trim()
      ? [{
          id: "add-template",
          content: (
            <TemplatePickCard
              action
              title="Add Template"
              description="From a Project ZIP"
              icon={PlusIcon}
              disabled={disabled}
              testId="create-project-add-template"
              onSelect={onImport}
            />
          ),
        }]
      : [];
    return (
      <section className="homepage-composer-templates" data-testid="create-project-templates">
        <div className="homepage-composer-templates-header">
          <h3>Templates</h3>
          {searchField}
          {sortMenu}
        </div>
        <HomepageGallery
          label="Templates"
          sections={[
            { label: "Starters", items: choices.filter((choice) => !isInstalledTemplate(choice.id)).map(card) },
            { label: "Installed", items: [...choices.filter((choice) => isInstalledTemplate(choice.id)).map(card), ...addTemplate] },
          ]}
          empty={empty}
        />
      </section>
    );
  }

  return (
    <div className="homepage-template-browser">
      <div className="homepage-template-toolbar">
        {searchField}
        {sortMenu}
        {onImport && (
          <Button
            variant="outline"
            size="sm"
            className="homepage-template-import"
            aria-label="Add Template"
            disabled={disabled}
            onClick={onImport}
          >
            <PlusIcon data-icon="inline-start" />
            <span className="homepage-optional-label">Add Template</span>
          </Button>
        )}
      </div>
      <HomepageGallery label="Templates" items={choices.map(card)} empty={empty} />
    </div>
  );
}
