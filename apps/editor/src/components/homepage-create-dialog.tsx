import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  CheckIcon,
  FolderGit2Icon,
  HardDriveIcon,
  ImagePlusIcon,
  LoaderCircleIcon,
  XIcon,
} from "lucide-react";
import { MAX_RENDER_SIZE, PIXEL_ART_DESIGN_SIZES, type ProjectAppearance } from "@haptic/core";
import { LabelHint, NumberField } from "@haptic/editor-kit";
import type { HostPlatform, NewProjectHosting } from "@haptic/vfs";
import { Alert, AlertDescription } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import { Checkbox } from "@haptic/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haptic/ui/components/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@haptic/ui/components/toggle-group";
import { HomepageTemplateBrowser, homepageTemplates, isInstalledTemplate } from "./homepage-template-browser";
import { ProjectCardPreview } from "./homepage-project-card";
import { ProjectIdentityBadge } from "./homepage-project-identity";
import {
  PROJECT_COLOR_PRESETS,
  PROJECT_ICON_PRESETS,
  prepareProjectPicture,
} from "./homepage-project-appearance";
import { offersPixelArtRendering, remoteNeedsAppStorage } from "../lib/create-project";
import type { ListedProject } from "../lib/listed-projects";
import { hasTouchInput } from "../lib/touch-input";
import type { NewRepositoryRequest } from "../services/source-control-publish";
import { useNativeHomepageAccount } from "./homepage-account-context";

// The device's accounts and the host APIs load when Remote is chosen, never with the Homepage.
const NewProjectRepositoryFields = lazy(() => import("./new-project-repository-fields"));

/** New Project's Hosting choices, in display order. */
const HOSTING_OPTIONS: ReadonlyArray<{ value: NewProjectHosting; label: string; icon: typeof HardDriveIcon }> = [
  { value: "local", label: "Local", icon: HardDriveIcon },
  { value: "remote", label: "Remote", icon: FolderGit2Icon },
];

const NATIVE_LAYERS_HINT = "Scene Layers draw at the screen's full resolution so text and menus stay sharp, while the world keeps its game pixels.";
const PIXEL_ART_HINT = "Sharp textures and whole-multiple pixel upscaling at full resolution, without anti-aliasing. Without Black Bars the view extends to fill the screen.";
const PIXEL_ART_RENDERING_HINT = "Draws the 3D world as few, large, hard pixels. Pixel Art Optimized does not: it keeps textures and upscaling sharp.";

/** Space kept between a revealed field and the edges of the form's scrollport. */
const FIELD_REVEAL_MARGIN = 8;

/** Scrolls the form, never the page, so `part` of it shows between the header and the footer. */
function revealInForm(form: HTMLElement | null, part: Element | null): void {
  if (!form || !(part instanceof HTMLElement) || !form.contains(part)) return;
  const area = form.getBoundingClientRect();
  const box = part.getBoundingClientRect();
  const above = box.top - (area.top + FIELD_REVEAL_MARGIN);
  const below = box.bottom - (area.bottom - FIELD_REVEAL_MARGIN);
  // A part taller than the scrollport keeps its top in view.
  if (above < 0) form.scrollTop += above;
  else if (below > 0) form.scrollTop += Math.min(below, above);
}

function nativeLocationStatus(
  hostPlatform: HostPlatform,
  pickFolder: boolean,
): string {
  if (pickFolder) return "Choose a folder when you create";
  if (hostPlatform === "electron") return "Projects folder";
  return "App Documents";
}

export function HomepageCreateDialog({
  open,
  onOpenChange,
  busy,
  mode = "create",
  project,
  chooseTemplate = false,
  name,
  onNameChange,
  suggestedName,
  nameIssue,
  appearance,
  onAppearanceChange,
  error,
  templateId,
  onTemplateIdChange,
  templates,
  onImportTemplate,
  hostPlatform,
  pickFolder,
  onPickFolderChange,
  width,
  onWidthChange,
  height,
  onHeightChange,
  blackBars,
  onBlackBarsChange,
  pixelArt,
  onPixelArtChange,
  pixelArtRendering = false,
  onPixelArtRenderingChange,
  nativeResolutionSceneLayers = false,
  onNativeResolutionSceneLayersChange,
  hosting = null,
  onHostingChange,
  rememberedOrigin = "",
  remoteReady = false,
  onRepositoryChange,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  mode?: "create" | "edit";
  /** The project being edited, for its card. */
  project?: ListedProject;
  /** Phones start on the templates; without it a template was chosen before opening. */
  chooseTemplate?: boolean;
  name: string;
  onNameChange: (name: string) => void;
  /** Create mode: placeholder name used when the field is left empty. */
  suggestedName?: string;
  nameIssue: string | null;
  appearance: ProjectAppearance;
  onAppearanceChange: (appearance: ProjectAppearance) => void;
  error?: string | null;
  templateId: string;
  onTemplateIdChange: (id: string) => void;
  onImportTemplate?: () => void;
  templates: Array<{ id: string; name: string; imageUrl?: string }>;
  hostPlatform: HostPlatform;
  pickFolder: boolean;
  onPickFolderChange: (pick: boolean) => void;
  width: number;
  onWidthChange: (value: number) => void;
  height: number;
  onHeightChange: (value: number) => void;
  blackBars: boolean;
  onBlackBarsChange: (value: boolean) => void;
  /** Pixel Art Optimized: project settings for pixel art (`pixelArtProjectSettings`). */
  pixelArt: boolean;
  onPixelArtChange: (value: boolean) => void;
  /**
   * Pixel Art Rendering: the project draws its 3D world as Pixel Art (`pixelArtRenderingSettings`). Offered for the
   * templates `offersPixelArtRendering` names (Blank and Basic 3D).
   */
  pixelArtRendering?: boolean;
  onPixelArtRenderingChange?: (value: boolean) => void;
  /** Native Resolution Scene Layers, offered with Pixel Art Optimized (the only Pixelated Upscaling it creates). */
  nativeResolutionSceneLayers?: boolean;
  onNativeResolutionSceneLayersChange?: (value: boolean) => void;
  /** Local or Remote; null hides the choice (editing, or no source control on this host). */
  hosting?: NewProjectHosting | null;
  onHostingChange?: (hosting: NewProjectHosting) => void;
  /** Remote: the host account the last Remote project used on this device. */
  rememberedOrigin?: string;
  /** Remote: the repository to create is complete. */
  remoteReady?: boolean;
  onRepositoryChange?: (request: NewRepositoryRequest | null) => void;
  onSubmit: () => void;
}) {
  const editing = mode === "edit";
  // Templates and details sit side by side; a phone shows one of them at a time.
  const [nameTouched, setNameTouched] = useState(false);
  const visibleNameIssue = nameTouched || name.length > 0 ? nameIssue : null;
  const [step, setStep] = useState<"templates" | "details">("details");
  useEffect(() => {
    if (open) setStep(!editing && chooseTemplate ? "templates" : "details");
  }, [open, editing, chooseTemplate]);
  const nameId = editing ? "homepage-rename-input" : "create-project-name";
  const fileInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const importRequest = useRef<AbortController | null>(null);
  const [imageIssue, setImageIssue] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  // Returning from the system picker runs the mobile foreground session check,
  // which hides the homepage and drops this dialog before the picture arrives.
  const holdSessionCheck = useNativeHomepageAccount()?.profile.holdSessionCheck;
  const pickerHold = useRef<(() => void) | null>(null);
  const releasePicker = () => {
    pickerHold.current?.();
    pickerHold.current = null;
  };

  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const resize = () => {
      // The software keyboard changes the visible viewport on iOS without
      // changing dvh. Preserve the layout when the user deliberately zooms.
      if (viewport && viewport.scale !== 1) return;
      const element = popup.current;
      const height = viewport?.height ?? window.innerHeight;
      if (!element || height <= 0) return;
      const top = viewport?.offsetTop ?? 0;
      element.style.setProperty("--homepage-visible-height", `${height}px`);
      element.style.setProperty("--homepage-visible-top", `${top}px`);
      // The keyboard covers the bottom of the screen, home indicator included.
      element.toggleAttribute(
        "data-keyboard-open",
        top + height < document.documentElement.clientHeight - 1,
      );
    };
    resize();
    const frame = requestAnimationFrame(resize);
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      window.removeEventListener("resize", resize);
    };
  }, [open]);

  // WebKit reveals the focused field by panning the visual viewport, which the
  // frame follows, so once the frame has resized the form scrolls the field
  // back into view itself.
  useEffect(() => {
    const element = form.current;
    if (!open || !element) return;
    const observer = new ResizeObserver(() => revealInForm(element, document.activeElement));
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, step]);

  useEffect(() => {
    setImageBusy(false);
    setImageIssue(null);
    setNameTouched(false);
    return () => {
      importRequest.current?.abort();
      importRequest.current = null;
      releasePicker();
    };
  }, [open]);

  // A picture import finishes after later edits, such as a color chosen while
  // it encodes, so it adds the picture to the appearance as it is then.
  const appearanceRef = useRef(appearance);
  appearanceRef.current = appearance;

  const showsPicture = Boolean(appearance.image) && appearance.cover !== "icon";
  const removePicture = () => {
    importRequest.current?.abort();
    importRequest.current = null;
    setImageBusy(false);
    setImageIssue(null);
    onAppearanceChange({ icon: appearance.icon, color: appearance.color });
  };
  const uploadPicture = async (file: File) => {
    importRequest.current?.abort();
    const request = new AbortController();
    importRequest.current = request;
    setImageBusy(true);
    setImageIssue(null);
    try {
      const image = await prepareProjectPicture(file, request.signal);
      if (!request.signal.aborted)
        onAppearanceChange({ ...appearanceRef.current, image, cover: "image" });
    } catch (cause) {
      if (!request.signal.aborted)
        setImageIssue(
          cause instanceof Error
            ? cause.message
            : "This picture could not be opened.",
        );
    } finally {
      releasePicker();
      if (importRequest.current === request) {
        importRequest.current = null;
        setImageBusy(false);
      }
    }
  };
  const placeholderName = suggestedName || "Untitled";
  const remote = hosting === "remote" && !editing;
  const remoteNeedsDocuments = remote && remoteNeedsAppStorage(hostPlatform);
  const canSubmit =
    !busy && !imageBusy && !nameIssue && Boolean(name.trim() || suggestedName) && (!remote || remoteReady);
  const submit = () => {
    if (canSubmit) onSubmit();
  };

  return (
    <Dialog
      open={open}
      // On iOS a tap on a control could count as an outside press (a target
      // replaced by a re-render, a native picker closing onto the backdrop) and
      // drop the form; only Cancel, the close button and Escape close it.
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent
        ref={popup}
        initialFocus={() =>
          hasTouchInput() || nameInput.current?.checkVisibility?.() === false
            ? popup.current
            : nameInput.current
        }
        className="homepage-theme homepage-composer"
        bodyClassName="flex flex-col gap-0 overflow-hidden p-0"
        data-testid={
          editing ? "homepage-rename-dialog" : "create-project-dialog"
        }
        data-mode={mode}
        data-step={step}
        showCloseButton={!busy}
      >
        <DialogHeader className="homepage-composer-header">
          {!editing && step === "details" && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="homepage-composer-back"
              aria-label="Choose Template"
              disabled={busy}
              onClick={() => setStep("templates")}
            >
              <ArrowLeftIcon />
            </Button>
          )}
          <DialogTitle>{editing ? "Edit Project" : "New Project"}</DialogTitle>
          {!editing && step === "details" && (
            <span className="homepage-composer-template">
              {homepageTemplates(templates, { debugMode: true }).find((template) => template.id === templateId)?.name}
            </span>
          )}
          <DialogDescription className="sr-only">
            {editing
              ? "Edit project name and appearance."
              : "Choose a starting point, then name and customize your project."}
          </DialogDescription>
        </DialogHeader>
        <div className="homepage-composer-layout">
          {!editing && (
            <HomepageTemplateBrowser
              templates={templates}
              selected={templateId}
              disabled={busy}
              composing
              onImport={onImportTemplate}
              onSelect={(id) => {
                onTemplateIdChange(id);
                setStep("details");
                requestAnimationFrame(() => {
                  const target = hasTouchInput()
                    ? popup.current
                    : nameInput.current;
                  target?.focus({ preventScroll: true });
                });
              }}
            />
          )}
          <div
            className="homepage-composer-details"
            data-testid="create-project-details"
            // Typing here chooses this sheet, should the window become too small for both (an Android keyboard).
            onFocusCapture={() => setStep("details")}
          >
            <form
              ref={form}
              id="homepage-project-form"
              className="homepage-composer-form"
              data-testid="create-project-form"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <ProjectCardPreview
                name={name.trim() || placeholderName}
                appearance={appearance}
                sourceControl={project ? project.sourceControl : remote}
                project={project}
              />
              <FieldGroup>
                <Field data-invalid={Boolean(visibleNameIssue)}>
                  <FieldLabel htmlFor={nameId}>Name</FieldLabel>
                  <Input
                    ref={nameInput}
                    onBlur={() => setNameTouched(true)}
                    id={nameId}
                    data-testid={nameId}
                    placeholder={placeholderName}
                    autoComplete="off"
                    disabled={busy}
                    value={name}
                    onChange={(event) => onNameChange(event.target.value)}
                    aria-invalid={Boolean(visibleNameIssue)}
                  />
                  {visibleNameIssue && (
                    <FieldError data-testid="create-project-name-issue">
                      {visibleNameIssue}
                    </FieldError>
                  )}
                </Field>
                {hosting !== null && !editing && (
                  <Field>
                    <FieldLabel id="create-project-hosting-label">Hosting</FieldLabel>
                    <ToggleGroup
                      variant="outline"
                      spacing={0}
                      aria-labelledby="create-project-hosting-label"
                      value={[hosting]}
                      disabled={busy}
                      onValueChange={(values) => {
                        const next = HOSTING_OPTIONS.find((option) => option.value === values[0]);
                        if (next) onHostingChange?.(next.value);
                      }}
                    >
                      {HOSTING_OPTIONS.map(({ value, label, icon: Icon }) => (
                        <ToggleGroupItem
                          key={value}
                          value={value}
                          data-testid={`create-project-hosting-${value}`}
                        >
                          <Icon data-icon="inline-start" />
                          {label}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </Field>
                )}
                {remote && onRepositoryChange && (
                  <Suspense fallback={null}>
                    <NewProjectRepositoryFields
                      projectName={name.trim() || placeholderName}
                      preferredOrigin={rememberedOrigin}
                      disabled={busy}
                      onRequestChange={onRepositoryChange}
                    />
                  </Suspense>
                )}
                <FieldSet
                  disabled={busy}
                  className="homepage-composer-identity"
                >
                  <FieldLegend
                    className="homepage-badge-legend"
                    variant="label"
                  >
                    <span>Color</span>
                    <ProjectIdentityBadge
                      appearance={appearance}
                      className="homepage-composer-inline-preview"
                    />
                  </FieldLegend>
                  <div className="homepage-composer-color-row">
                    <div
                      className="homepage-composer-color-grid"
                      role="group"
                      aria-label="Project Color"
                    >
                      {PROJECT_COLOR_PRESETS.map(({ id, label }) => (
                        <Button
                          key={id}
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="homepage-color-choice"
                          aria-label={label}
                          aria-pressed={appearance.color === id}
                          onClick={() =>
                            onAppearanceChange({ ...appearance, color: id })
                          }
                        >
                          <span
                            className="homepage-color-blob"
                            data-color={id}
                          >
                            {appearance.color === id && <CheckIcon />}
                          </span>
                        </Button>
                      ))}
                    </div>
                  </div>
                </FieldSet>
                <FieldSet
                  disabled={busy}
                  className="homepage-composer-identity"
                >
                  <FieldLegend variant="label">Icon</FieldLegend>
                  <div className="homepage-composer-color-row">
                    <div
                      className="homepage-composer-icon-grid"
                      role="group"
                      aria-label="Project Icon"
                    >
                      {PROJECT_ICON_PRESETS.map(({ id, label, icon: Icon }) => (
                        <Button
                          key={id}
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="homepage-icon-choice"
                          data-color={appearance.color}
                          aria-label={label}
                          aria-pressed={appearance.icon === id && !showsPicture}
                          onClick={() =>
                            onAppearanceChange({
                              ...appearance,
                              icon: id,
                              ...(appearance.image ? { cover: "icon" } : {}),
                            })
                          }
                        >
                          <Icon />
                        </Button>
                      ))}
                    </div>
                    <div className="homepage-composer-upload">
                      {appearance.image && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="homepage-icon-choice homepage-picture-choice"
                          aria-label="Use Picture"
                          aria-pressed={showsPicture}
                          disabled={busy || imageBusy}
                          onClick={() =>
                            onAppearanceChange({ ...appearance, cover: "image" })
                          }
                        >
                          <img src={appearance.image} alt="" />
                        </Button>
                      )}
                      <input
                        ref={fileInput}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        aria-label="Upload Picture"
                        className="sr-only"
                        tabIndex={-1}
                        disabled={busy || imageBusy}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) void uploadPicture(file);
                          else releasePicker();
                        }}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || imageBusy}
                        onClick={() => {
                          const input = fileInput.current;
                          if (!input) return;
                          pickerHold.current ??= holdSessionCheck?.() ?? null;
                          input.addEventListener("cancel", releasePicker, {
                            once: true,
                          });
                          input.click();
                        }}
                      >
                        {imageBusy ? (
                          <LoaderCircleIcon
                            data-icon="inline-start"
                            className="animate-spin"
                          />
                        ) : (
                          <ImagePlusIcon data-icon="inline-start" />
                        )}
                        {appearance.image
                          ? "Replace Picture"
                          : "Upload Picture"}
                      </Button>
                      {appearance.image && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Remove Picture"
                          disabled={busy || imageBusy}
                          onClick={removePicture}
                        >
                          <XIcon />
                        </Button>
                      )}
                    </div>
                  </div>
                  {imageIssue && <FieldError>{imageIssue}</FieldError>}
                </FieldSet>
                {!editing && (
                  <details
                    className="homepage-project-options"
                    onToggle={(event) => {
                      if (event.currentTarget.open) revealInForm(form.current, event.currentTarget);
                    }}
                  >
                    <summary>Options</summary>
                    <FieldGroup>
                      {hostPlatform === "web" ? (
                        <Field>
                          <LabelHint hint="Export a project backup to keep a separate copy.">
                            <FieldLabel>Location</FieldLabel>
                          </LabelHint>
                          <FieldDescription>
                            Stored in this browser on this device.
                          </FieldDescription>
                        </Field>
                      ) : (
                        <Field>
                          <FieldLabel>Location</FieldLabel>
                          <ToggleGroup
                            variant="outline"
                            spacing={0}
                            aria-label="Location"
                            value={[pickFolder ? "folder" : "default"]}
                            disabled={busy}
                            onValueChange={(values) => {
                              if (values[0])
                                onPickFolderChange(values[0] === "folder");
                            }}
                          >
                            <ToggleGroupItem
                              value="default"
                              data-testid="create-project-app-documents"
                            >
                              {hostPlatform === "electron"
                                ? "Projects Folder"
                                : "App Documents"}
                            </ToggleGroupItem>
                            <ToggleGroupItem
                              value="folder"
                              disabled={remoteNeedsDocuments}
                              data-testid="create-project-choose-location"
                            >
                              Choose Folder
                            </ToggleGroupItem>
                          </ToggleGroup>
                          <FieldDescription data-testid="create-project-location">
                            {remoteNeedsDocuments
                              ? "Remote projects are created in App Documents: Haptic can't run Git in a folder you choose on this device."
                              : nativeLocationStatus(hostPlatform, pickFolder)}
                          </FieldDescription>
                        </Field>
                      )}
                      {isInstalledTemplate(templateId) ? (
                        <FieldDescription data-testid="create-project-template-settings">
                          Resolution, bars and pixel art come from the template.
                        </FieldDescription>
                      ) : (
                        <>
                          <Field>
                            <FieldLabel htmlFor="create-project-width">
                              Resolution
                            </FieldLabel>
                            <div className="homepage-resolution">
                              <NumberField
                                disabled={busy}
                                id="create-project-width"
                                min={1}
                                max={MAX_RENDER_SIZE}
                                step={1}
                                value={width}
                                onChange={onWidthChange}
                                data-testid="create-project-width"
                                aria-label="Render Width"
                              />
                              <span>&times;</span>
                              <NumberField
                                disabled={busy}
                                id="create-project-height"
                                min={1}
                                max={MAX_RENDER_SIZE}
                                step={1}
                                value={height}
                                onChange={onHeightChange}
                                data-testid="create-project-height"
                                aria-label="Render Height"
                              />
                            </div>
                          </Field>
                          <Field orientation="horizontal">
                            <Checkbox
                              disabled={busy}
                              id="create-project-black-bars"
                              checked={blackBars}
                              onCheckedChange={(checked) =>
                                onBlackBarsChange(checked === true)
                              }
                              data-testid="create-project-black-bars"
                            />
                            <FieldLabel htmlFor="create-project-black-bars">
                              Black Bars
                            </FieldLabel>
                          </Field>
                          <Field orientation="horizontal">
                            <Checkbox
                              disabled={busy}
                              id="create-project-pixel-art"
                              checked={pixelArt}
                              onCheckedChange={(checked) =>
                                onPixelArtChange(checked === true)
                              }
                              data-testid="create-project-pixel-art"
                              aria-describedby="create-project-pixel-art-description"
                            />
                            <FieldContent>
                              <LabelHint hint={PIXEL_ART_HINT}>
                                <FieldLabel htmlFor="create-project-pixel-art">
                                  Pixel Art Optimized
                                </FieldLabel>
                              </LabelHint>
                              <FieldDescription id="create-project-pixel-art-description" className="sr-only">
                                {PIXEL_ART_HINT}
                              </FieldDescription>
                            </FieldContent>
                          </Field>
                          {pixelArt ? (
                            <Field>
                              <FieldLabel>Pixel Art Size</FieldLabel>
                              <ToggleGroup
                                variant="outline"
                                spacing={0}
                                aria-label="Pixel Art Size"
                                value={PIXEL_ART_DESIGN_SIZES.some((size) => size.width === width && size.height === height)
                                  ? [`${width}x${height}`] : []}
                                disabled={busy}
                                onValueChange={(values) => {
                                  const size = PIXEL_ART_DESIGN_SIZES.find((entry) => `${entry.width}x${entry.height}` === values[0]);
                                  if (!size) return;
                                  onWidthChange(size.width);
                                  onHeightChange(size.height);
                                }}
                                data-testid="create-project-pixel-art-size"
                              >
                                {PIXEL_ART_DESIGN_SIZES.map((size) => (
                                  <ToggleGroupItem key={`${size.width}x${size.height}`} value={`${size.width}x${size.height}`}>
                                    {size.width} &times; {size.height}
                                  </ToggleGroupItem>
                                ))}
                              </ToggleGroup>
                            </Field>
                          ) : null}
                          {pixelArt && onNativeResolutionSceneLayersChange ? (
                            <Field orientation="horizontal">
                              <Checkbox
                                disabled={busy}
                                id="create-project-native-layers"
                                checked={nativeResolutionSceneLayers}
                                onCheckedChange={(checked) =>
                                  onNativeResolutionSceneLayersChange(checked === true)
                                }
                                data-testid="create-project-native-layers"
                                aria-describedby="create-project-native-layers-description"
                              />
                              <FieldContent>
                                <LabelHint hint={NATIVE_LAYERS_HINT}>
                                  <FieldLabel htmlFor="create-project-native-layers">
                                    Native Resolution Scene Layers
                                  </FieldLabel>
                                </LabelHint>
                                <FieldDescription id="create-project-native-layers-description" className="sr-only">
                                  {NATIVE_LAYERS_HINT}
                                </FieldDescription>
                              </FieldContent>
                            </Field>
                          ) : null}
                          {onPixelArtRenderingChange && offersPixelArtRendering(templateId) ? (
                            <Field orientation="horizontal">
                              <Checkbox
                                disabled={busy}
                                id="create-project-pixel-art-rendering"
                                checked={pixelArtRendering}
                                onCheckedChange={(checked) =>
                                  onPixelArtRenderingChange(checked === true)
                                }
                                data-testid="create-project-pixel-art-rendering"
                                aria-describedby="create-project-pixel-art-rendering-description"
                              />
                              <FieldContent>
                                <LabelHint hint={PIXEL_ART_RENDERING_HINT}>
                                  <FieldLabel htmlFor="create-project-pixel-art-rendering">
                                    Pixel Art Rendering
                                  </FieldLabel>
                                </LabelHint>
                                <FieldDescription id="create-project-pixel-art-rendering-description" className="sr-only">
                                  {PIXEL_ART_RENDERING_HINT}
                                </FieldDescription>
                              </FieldContent>
                            </Field>
                          ) : null}
                        </>
                      )}
                    </FieldGroup>
                  </details>
                )}
                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
              </FieldGroup>
            </form>
            <DialogFooter
              className="homepage-composer-footer"
              data-testid="create-project-footer"
            >
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="homepage-project-form"
                disabled={!canSubmit}
                data-testid={
                  editing
                    ? "homepage-rename-confirm"
                    : "create-project-submit"
                }
              >
                {busy && (
                  <LoaderCircleIcon
                    data-icon="inline-start"
                    className="animate-spin"
                  />
                )}
                {editing ? "Save" : "Create"}
              </Button>
            </DialogFooter>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
