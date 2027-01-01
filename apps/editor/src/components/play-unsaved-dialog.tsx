import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";

export type PlayUnsavedChoice = "save" | "skip";

export type UnsavedQuestionPurpose = "play" | "preview" | "packaging";

const QUESTIONS: Record<UnsavedQuestionPurpose, { description: string; save: string }> = {
  play: { description: "Save your changes before playing? Play Without Saving runs your current edits without saving them first.", save: "Save & Play" },
  preview: { description: "Preview Build uses the saved project. Save your changes before building?", save: "Save & Preview" },
  packaging: { description: "Packaging uses the saved project. Save your changes before packaging?", save: "Save & Package" },
};

export type PlayUnsavedDialogProps = {
  open: boolean;
  dirtyNames: readonly string[];
  /**
   * What saving is for. Preview Build and Packaging make the game from the saved project, so they offer no Play
   * Without Saving: unsaved edits would silently be missing from it.
   */
  purpose: UnsavedQuestionPurpose;
  onChoose: (choice: PlayUnsavedChoice) => void;
  onCancel: () => void;
};

/** Play, Preview Build and Packaging never write unsaved edits to disk without asking first. */
export function PlayUnsavedDialog({
  open,
  dirtyNames,
  purpose,
  onChoose,
  onCancel,
}: PlayUnsavedDialogProps) {
  const names = dirtyNames.join(", ");
  const question = QUESTIONS[purpose];
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <AlertDialogContent data-testid="play-unsaved-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
          <AlertDialogDescription>
            {question.description}
          </AlertDialogDescription>
          {names ? (
            <p className="max-h-32 overflow-y-auto text-xs break-words text-muted-foreground" data-testid="play-unsaved-names">
              {names}
            </p>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="play-unsaved-cancel">Cancel</AlertDialogCancel>
          {purpose !== "play" ? null : (
            <AlertDialogAction
              variant="outline"
              data-testid="play-unsaved-skip"
              onClick={() => onChoose("skip")}
            >
              Play Without Saving
            </AlertDialogAction>
          )}
          <AlertDialogAction data-testid="play-unsaved-save" onClick={() => onChoose("save")}>
            {question.save}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
