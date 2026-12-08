import { defineComponent, h, onMounted } from "vue";
// Vue composables, aliased so the React hook lint rules do not take them for React hooks.
import { useData as siteData, useRouter as siteRouter, type Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import "@fontsource-variable/onest";
import {
  Aperture,
  AudioLines,
  Box,
  BrainCircuit,
  Bug,
  FolderOpen,
  Gamepad2,
  Globe,
  Grid2x2,
  Orbit,
  PanelsTopLeft,
  Workflow,
} from "lucide-vue-next";
import "./custom.css";
import "../cache/node-previews/node-previews.css";
import "./node-previews.css";
import { installEmbedding } from "./embedded";

/** Lucide icons available to Markdown pages as `<IconName />`. */
const icons = {
  Aperture,
  AudioLines,
  Box,
  BrainCircuit,
  Bug,
  FolderOpen,
  Gamepad2,
  Globe,
  Grid2x2,
  Orbit,
  PanelsTopLeft,
  Workflow,
};

/** The default layout; inside the editor's Documentation tab it also joins the editor (`embedded.ts`). */
const Layout = defineComponent({
  setup() {
    const { isDark } = siteData();
    const router = siteRouter();
    onMounted(() => installEmbedding(router, isDark));
    return () => h(DefaultTheme.Layout);
  },
});

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    for (const [name, icon] of Object.entries(icons)) {
      app.component(`Icon${name}`, icon);
    }
  },
} satisfies Theme;
