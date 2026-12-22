import { useEffect, useRef } from "react";
import {
  CheckIcon,
  GitBranchIcon,
  HardDriveIcon,
  MoreHorizontalIcon,
} from "lucide-react";
import { ContextMenuOverlay, useContextMenu } from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@haptic/ui/components/card";
import type { ProjectAppearance } from "@haptic/core";
import type { ListedProject } from "../lib/listed-projects";
import {
  ProjectCover,
  ProjectIdentityBadge,
} from "./homepage-project-identity";
import { describeProjectActivity } from "../lib/project-activity";
import { useHomepageCardTouch } from "./use-homepage-card-touch";

type ProjectCardLayout = "large" | "small" | "list";

function ProjectBadges({ sourceControl }: { sourceControl: boolean }) {
  return (
    <div className="homepage-project-badges">
      <Badge data-testid="homepage-project-local">
        <HardDriveIcon data-icon="inline-start" />
        Local
      </Badge>
      {sourceControl && (
        <Badge
          variant="secondary"
          className="homepage-project-badge-secondary"
          data-testid="homepage-project-source-control"
        >
          <GitBranchIcon data-icon="inline-start" />
          <span className="homepage-project-badge-label">Source Control</span>
        </Badge>
      )}
    </div>
  );
}

/** What a project's card shows: its cover, name and status. */
function ProjectCardFace({
  name,
  appearance,
  activity,
  sourceControl = false,
  layout = "large",
}: {
  name: string;
  appearance?: ProjectAppearance;
  activity: { label: string; title: string } | null;
  sourceControl?: boolean;
  layout?: ProjectCardLayout;
}) {
  return (
    <>
      <CardContent className="homepage-project-well">
        {layout === "list" ? (
          <ProjectIdentityBadge appearance={appearance} />
        ) : (
          <ProjectCover appearance={appearance} />
        )}
      </CardContent>
      <CardHeader className="homepage-project-caption">
        <CardTitle>
          <span>{name}</span>
        </CardTitle>
        <div className="homepage-project-meta">
          {activity && (
            <CardDescription title={activity.title}>{activity.label}</CardDescription>
          )}
          {layout !== "list" && <ProjectBadges sourceControl={sourceControl} />}
        </div>
      </CardHeader>
      {layout === "list" && <ProjectBadges sourceControl={sourceControl} />}
    </>
  );
}

/** The card a project being created or edited has in the Project Browser, as the form fills it in. */
export function ProjectCardPreview({
  project,
  ...face
}: {
  name: string;
  appearance: ProjectAppearance;
  sourceControl?: boolean;
  /** The project being edited; a new one was created just now. */
  project?: ListedProject;
}) {
  return (
    <Card
      className="homepage-project-card homepage-project-card-preview"
      data-layout="large"
      data-testid="project-identity-preview"
      role="img"
      aria-label="Project Card Preview"
    >
      <ProjectCardFace
        {...face}
        activity={project ? describeProjectActivity(project) : { label: "Just now", title: "" }}
      />
    </Card>
  );
}

export function HomepageProjectCard({
  project,
  busy,
  layout = "large",
  deleting,
  selecting = false,
  selected = false,
  onOpen,
  onEdit,
  onRemove,
  onToggleSelected,
}: {
  project: ListedProject;
  busy: boolean;
  layout?: ProjectCardLayout;
  deleting: boolean;
  /** Selection mode: activating the card toggles its selection instead of opening it. */
  selecting?: boolean;
  selected?: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onRemove: () => void;
  /** Selects or deselects the project; outside selection mode it enters the mode with this project selected. */
  onToggleSelected: () => void;
}) {
  const name = project.label;
  const holding = useRef(false);
  const { menu, closeMenu, bind, openMenuAt } = useContextMenu({
    enabled: !busy && !selecting,
    items: [
      {
        id: "open",
        label: "Open",
        testId: "homepage-project-open",
        onSelect: onOpen,
      },
      {
        id: "edit",
        label: "Edit",
        testId: "homepage-project-rename",
        onSelect: onEdit,
      },
      {
        id: "select",
        label: "Select Project",
        testId: "homepage-project-select",
        onSelect: onToggleSelected,
      },
      {
        id: "remove",
        label: deleting ? "Delete" : "Remove From List",
        testId: "homepage-project-remove",
        onSelect: onRemove,
      },
    ],
  });
  const touch = useHomepageCardTouch(!busy && !menu?.open);
  useEffect(() => {
    if (menu?.open) {
      holding.current = true;
      return;
    }
    const id = requestAnimationFrame(() => {
      holding.current = false;
    });
    return () => cancelAnimationFrame(id);
  }, [menu?.open]);

  return (
    <Card
      className="homepage-project-card"
      data-layout={layout}
      data-color={project.appearance?.color ?? "stone"}
      data-testid={`open-listed-project-${project.name}`}
      data-selected={selecting ? selected : undefined}
      {...bind}
      onPointerEnter={touch.onPointerEnter}
      onPointerDown={(event) => {
        if (touch.onPointerDown(event)) bind.onPointerDown(event);
      }}
      onKeyDown={(event) => {
        if (
          !selecting &&
          (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))
        ) {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          openMenuAt(rect.x + rect.width / 2, rect.y + rect.height / 2);
        }
      }}
    >
      <ProjectCardFace
        name={name}
        appearance={project.appearance}
        activity={describeProjectActivity(project)}
        sourceControl={project.sourceControl}
        layout={layout}
      />
      <Button
        className="homepage-card-open"
        variant="ghost"
        aria-label={selecting ? `Select ${name}` : `Open Project ${name}`}
        aria-pressed={selecting ? selected : undefined}
        disabled={busy}
        onClick={(event) => {
          // Keyboard/assistive activation must not be swallowed by the hold release guard.
          if (
            touch.shouldActivate(event) &&
            (event.detail === 0 || !holding.current)
          ) {
            if (selecting) onToggleSelected();
            else onOpen();
          }
        }}
      />
      {selecting ? (
        <span
          className="homepage-project-select"
          data-selected={selected}
          aria-hidden="true"
        >
          {selected && <CheckIcon />}
        </span>
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          className="homepage-project-actions"
          aria-label={`Project Actions for ${name}`}
          disabled={busy}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            openMenuAt(rect.right, rect.bottom);
          }}
        >
          <MoreHorizontalIcon />
        </Button>
      )}
      <ContextMenuOverlay
        menu={menu}
        onClose={closeMenu}
        contentTestId="homepage-project-menu"
      />
    </Card>
  );
}
