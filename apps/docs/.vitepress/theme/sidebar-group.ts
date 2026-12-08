import { defineComponent, h, onMounted, ref, type PropType } from "vue";
import type { DefaultTheme } from "vitepress/theme";
import VPSidebarGroup from "vitepress/dist/client/theme-default/components/VPSidebarGroup.vue";

/**
 * The sidebar's link list, drawn in the browser only. The node reference sidebars list hundreds of pages, and
 * prerendering them into every page's HTML was most of the site's size; the page's own content, the navigation bar
 * and the sitemap still reach crawlers. The config aliases VPSidebar's import of `./VPSidebarGroup.vue` to this.
 */
export default defineComponent({
  name: "HapticSidebarGroup",
  props: { items: { type: Array as PropType<DefaultTheme.SidebarItem[]>, required: true } },
  setup(props) {
    const mounted = ref(false);
    onMounted(() => {
      mounted.value = true;
    });
    return () => (mounted.value ? h(VPSidebarGroup, { items: props.items }) : null);
  },
});
