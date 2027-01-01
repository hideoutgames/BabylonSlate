/**
 * `@haptic/core` with its label functions behind a switch, for a test that changing how names are shown changes nothing
 * else. Use it in the test's own mock:
 *
 * ```ts
 * const labels = vi.hoisted(() => ({ word: "" }));
 * vi.mock("@haptic/core", async (original) => (await import("../testing/label-switch")).withLabelSwitch(await original(), labels));
 * ```
 *
 * While `labels.word` is set, every name reads with that word in front of it, as after a change of the functions.
 */
export function withLabelSwitch(core: typeof import("@haptic/core"), labels: { word: string }): typeof import("@haptic/core") {
  const switched = (format: (key: string) => string) => (key: string) => labels.word ? `${labels.word} ${format(key)}` : format(key);
  return {
    ...core,
    formatMemberName: switched(core.formatMemberName),
    humanizePropertyLabel: switched(core.humanizePropertyLabel),
    formatEventMemberName: switched(core.formatEventMemberName),
  };
}
