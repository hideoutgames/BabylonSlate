import test from "node:test";
import assert from "node:assert/strict";
import {
  HAS_POLICY_HINT,
  findCostlyCssSelectors,
  findCostlyTailwindClasses,
  isCostlyHasSelector,
  isCostlyTailwindClass,
  scanRepository,
} from "./css-has-policy.mjs";

test("no stylesheet or Tailwind class in the repository styles past a :has()", async () => {
  const found = await scanRepository(process.cwd());
  assert.deepEqual(
    found.map((entry) => `${entry.path}:${entry.line}: ${entry.selector}`),
    [],
    HAS_POLICY_HINT,
  );
});

test("a :has() followed by a combinator is costly at any nesting depth", () => {
  for (const selector of [
    ".a:has(.b) > .c",
    ".a:has(.b) .c",
    ".a:has(.b) + .c",
    ".a:has(.b) ~ .c",
    "html:has(.intro) body",
    ".row:not(:has(> [role=\"switch\"])) > :first-child",
    ".row:has(> .description:not(.sr-only)) > :not(:first-child, .description)",
    ":is(:where(.group\\/alert):has(> svg) *)",
    ".label:has(:disabled) :is(:disabled, [data-disabled])",
    ":is(.a:has(> .b) > .c, .a:has(> .b) .d)",
    ":is(.a:has(.b), .c) > .d",
  ]) {
    assert.equal(isCostlyHasSelector(selector), true, selector);
  }
});

test("a :has() on the styled element itself is allowed", () => {
  for (const selector of [
    ".a:has(.b)",
    ".a:has(> .b .c)",
    ".row:not(:has(> [role=\"switch\"]))",
    ".parent .row:has(+ .dependent)",
    ".knot:hover:not(:has(.handle:hover))",
    "[data-tool=\"cut\"] :is(.pane, .node:has(.knot), .edge)",
    ".a:has(.b), .c > .d",
    ".a .b",
  ]) {
    assert.equal(isCostlyHasSelector(selector), false, selector);
  }
});

test("stylesheet findings carry the selector's line and ignore comments and at-rules", () => {
  const css = [
    "/* .x:has(.y) > .z { } */",
    ".ok:has(> .b) { color: red; }",
    "@media (width < 30rem) {",
    "  .bad:not(:has(> .b)) > .c,",
    "  .other { order: 1; }",
    "}",
  ].join("\n");
  assert.deepEqual(findCostlyCssSelectors(css), [
    { line: 4, selector: ".bad:not(:has(> .b)) > .c, .other" },
  ]);
});

test("Tailwind group-has, peer-has and has- followed by a child or descendant variant are costly", () => {
  for (const token of [
    "group-has-[>svg]/alert:col-start-2",
    "group-has-data-[slot=media]/content:col-start-2",
    "sm:group-data-[size=default]/content:group-has-data-[slot=media]/content:col-start-2",
    "peer-has-checked:opacity-50",
    "group-has-[[data-node-title]:hover]/node:opacity-40",
    "has-disabled:[&_:is(:disabled,[data-disabled])]:opacity-100",
    "has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
    "@md/field-group:has-[>[data-slot=field-content]]:[&>[role=checkbox]]:mt-px",
    "has-[>[data-slot=field]]:*:p-2",
    "has-checked:**:text-primary",
    "[&:has(.b)_.c]:block",
  ]) {
    assert.equal(isCostlyTailwindClass(token), true, token);
  }
  for (const token of [
    "has-disabled:opacity-50",
    "has-[>svg]:grid-cols-[auto_1fr]",
    "has-data-[icon=inline-start]:pl-2",
    "has-[>svg]:[--alert-title-column:2]",
    "*:[svg]:row-span-2",
    "[&>[role=checkbox]]:mt-(--field-toggle-offset)",
    "group-hover/title:opacity-40",
  ]) {
    assert.equal(isCostlyTailwindClass(token), false, token);
  }
});

test("Tailwind findings come from class strings with their line", () => {
  const source = [
    "const a = cn(\"flex has-[>svg]:gap-2\",",
    "  `font-medium group-has-[>svg]/alert:col-start-2`);",
  ].join("\n");
  assert.deepEqual(findCostlyTailwindClasses(source), [
    { line: 2, selector: "group-has-[>svg]/alert:col-start-2" },
  ]);
});
