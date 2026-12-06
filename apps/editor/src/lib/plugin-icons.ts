import {
  ActivityIcon,
  AudioLinesIcon,
  BoxIcon,
  BoxesIcon,
  BracesIcon,
  CameraIcon,
  CircleStopIcon,
  CompassIcon,
  DatabaseIcon,
  FlagIcon,
  FolderIcon,
  Gamepad2Icon,
  GitBranchIcon,
  GlobeIcon,
  HammerIcon,
  ImageIcon,
  LayersIcon,
  LightbulbIcon,
  MapIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  MusicIcon,
  PackageIcon,
  PaintbrushIcon,
  PaletteIcon,
  PersonStandingIcon,
  PlugIcon,
  PlusIcon,
  RadioIcon,
  SettingsIcon,
  ShieldIcon,
  SparklesIcon,
  SplitIcon,
  StarIcon,
  Trash2Icon,
  WandSparklesIcon,
  WorkflowIcon,
  WrenchIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { PhosphorPuzzlePieceIcon, TablerClickIcon, TablerCodeIcon, TablerMovieIcon, TablerRocketIcon, TablerTerminalIcon } from "@haptic/editor-kit";
import { DiscordIcon } from "./discord-icon";

/** Static Lucide imports keep plugin metadata from loading the whole icon library. */
export const PLUGIN_ICON_OPTIONS: ReadonlyArray<{
  key: string;
  label: string;
  icon: LucideIcon;
}> = [
  { key: "Activity", label: "Activity", icon: ActivityIcon },
  { key: "AudioLines", label: "Audio Lines", icon: AudioLinesIcon },
  { key: "Box", label: "Box", icon: BoxIcon },
  { key: "Boxes", label: "Boxes", icon: BoxesIcon },
  { key: "Braces", label: "Braces", icon: BracesIcon },
  { key: "Camera", label: "Camera", icon: CameraIcon },
  { key: "CircleStop", label: "Circle Stop", icon: CircleStopIcon },
  { key: "Code", label: "Code", icon: TablerCodeIcon },
  { key: "Compass", label: "Compass", icon: CompassIcon },
  { key: "Database", label: "Database", icon: DatabaseIcon },
  { key: "Film", label: "Film", icon: TablerMovieIcon },
  { key: "Flag", label: "Flag", icon: FlagIcon },
  { key: "Folder", label: "Folder", icon: FolderIcon },
  { key: "Gamepad2", label: "Gamepad", icon: Gamepad2Icon },
  { key: "GitBranch", label: "Git Branch", icon: GitBranchIcon },
  { key: "Globe", label: "Globe", icon: GlobeIcon },
  { key: "Hammer", label: "Hammer", icon: HammerIcon },
  { key: "Image", label: "Image", icon: ImageIcon },
  { key: "Layers", label: "Layers", icon: LayersIcon },
  { key: "Lightbulb", label: "Lightbulb", icon: LightbulbIcon },
  { key: "Map", label: "Map", icon: MapIcon },
  { key: "MessageSquare", label: "Message Square", icon: MessageSquareIcon },
  { key: "MessagesSquare", label: "Messages Square", icon: MessagesSquareIcon },
  {
    key: "MousePointerClick",
    label: "Mouse Pointer Click",
    icon: TablerClickIcon,
  },
  { key: "Music", label: "Music", icon: MusicIcon },
  { key: "Package", label: "Package", icon: PackageIcon },
  { key: "Paintbrush", label: "Paintbrush", icon: PaintbrushIcon },
  { key: "Palette", label: "Palette", icon: PaletteIcon },
  { key: "PersonStanding", label: "Person Standing", icon: PersonStandingIcon },
  { key: "Plug", label: "Plug", icon: PlugIcon },
  { key: "Plus", label: "Plus", icon: PlusIcon },
  { key: "Puzzle", label: "Puzzle", icon: PhosphorPuzzlePieceIcon },
  { key: "Radio", label: "Radio", icon: RadioIcon },
  { key: "Rocket", label: "Rocket", icon: TablerRocketIcon },
  { key: "Settings", label: "Settings", icon: SettingsIcon },
  { key: "Shield", label: "Shield", icon: ShieldIcon },
  { key: "Sparkles", label: "Sparkles", icon: SparklesIcon },
  { key: "Split", label: "Split", icon: SplitIcon },
  { key: "Star", label: "Star", icon: StarIcon },
  { key: "Terminal", label: "Terminal", icon: TablerTerminalIcon },
  { key: "Trash2", label: "Trash", icon: Trash2Icon },
  { key: "WandSparkles", label: "Wand Sparkles", icon: WandSparklesIcon },
  { key: "Workflow", label: "Workflow", icon: WorkflowIcon },
  { key: "Wrench", label: "Wrench", icon: WrenchIcon },
  { key: "Zap", label: "Zap", icon: ZapIcon },
];

/** Brand marks for bundled extensions. Extensions can name them, but the icon picker does not offer them. */
const BRAND_ICONS: ReadonlyMap<string, LucideIcon> = new Map([["Discord", DiscordIcon]]);

export function resolvePluginIcon(
  iconKey: string | null | undefined,
): LucideIcon | undefined {
  const key = iconKey?.trim().replace(/Icon$/, "");
  if (!key) return undefined;
  return PLUGIN_ICON_OPTIONS.find((option) => option.key === key)?.icon ?? BRAND_ICONS.get(key);
}
