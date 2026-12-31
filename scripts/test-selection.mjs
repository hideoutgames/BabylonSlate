import { posix } from "node:path";

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const ROOT_STATIC_INPUT =
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig(?:\.[^/]+)?\.json|vitest(?:\.[^/]+)?\.[cm]?[jt]s|eslint\.config\.[cm]?[jt]s)$/;

const RELATED_TESTS = new Map([
  [
    ".github/workflows/verify.yml",
    ["scripts/verification-policy.test.mjs"],
  ],
  [
    ".github/workflows/distribute.yml",
    ["scripts/distribution/workflow.test.mjs"],
  ],
  [".github/workflows/preview.yml", ["scripts/distribution/workflow.test.mjs"]],
  [
    ".github/workflows/security.yml",
    [
      "scripts/security-workflow.test.mjs",
      "scripts/distribution/workflow.test.mjs",
    ],
  ],
  [
    ".github/workflows/webkit-smoke.yml",
    [
      "scripts/webkit-smoke-retry.test.mjs",
      "scripts/distribution/workflow.test.mjs",
    ],
  ],
  [
    ".github/workflows/webkit-smoke-retry.yml",
    [
      "scripts/webkit-smoke-retry.test.mjs",
      "scripts/distribution/workflow.test.mjs",
    ],
  ],
  // The runner, the unit gate, the wait helper and distribution preflight read the unit parts and required jobs.
  [
    "scripts/verification-policy.mjs",
    [
      "scripts/test-runner.test.mjs",
      "scripts/verify-unit-gate.test.mjs",
      "scripts/agent-wait.test.mjs",
      "scripts/distribution/preflight.test.mjs",
    ],
  ],
  ["scripts/test-selection.mjs", ["scripts/preflight-selection.test.mjs"]],
  ["scripts/browser-session.mjs", ["scripts/test-build.test.mjs"]],
  ["scripts/build-test-artifact.mjs", ["scripts/test-build.test.mjs"]],
  [
    "scripts/check-public-hygiene.mjs",
    ["packages/test-kit/src/public-hygiene.test.ts"],
  ],
  ["scripts/run-tests.mjs", ["scripts/test-runner.test.mjs"]],
  ["scripts/browser-timings.json", ["scripts/browser-partition.test.mjs"]],
]);

function isRepositoryMetadata(file) {
  return (
    file.endsWith(".md") ||
    file.endsWith(".mdc") ||
    file === ".editorconfig" ||
    file === ".gitattributes" ||
    file === ".gitignore" ||
    file.startsWith(".agents/") ||
    file.startsWith(".github/")
  );
}

/** Local preflight is deliberately narrower than the mandatory CI suite. */
export function selectChecks(files, workspace, availableTests = []) {
  const packages = new Set();
  const unitTests = new Set();
  const toolingTests = new Set();
  const distributionTests = new Set();
  const normalizedTests = availableTests.map((test) =>
    test.replaceAll("\\", "/"),
  );
  const existing = new Set(normalizedTests);
  let allTypes = false;
  let allTooling = false;
  let docs = false;

  const addEditorTypes = () => {
    const editor = workspace.find((pkg) => pkg.path === "apps/editor");
    if (editor) packages.add(editor.name);
  };
  const addTest = (test) => {
    if (!existing.has(test)) return;
    if (test.startsWith("scripts/distribution/")) distributionTests.add(test);
    else if (test.startsWith("scripts/")) toolingTests.add(test);
    else unitTests.add(test);
  };

  for (const originalFile of files) {
    const file = originalFile.replaceAll("\\", "/");
    addTest(file);
    if (SOURCE_FILE.test(file) && !TEST_FILE.test(file)) {
      const stem = file.replace(SOURCE_FILE, "");
      for (const candidate of normalizedTests) {
        if (
          posix.dirname(candidate) === posix.dirname(file) &&
          candidate.startsWith(`${stem}.`) &&
          TEST_FILE.test(candidate)
        )
          addTest(candidate);
      }
    }
    for (const related of RELATED_TESTS.get(file) ?? []) addTest(related);

    if (file.startsWith("docs/")) {
      docs = true;
      addTest("apps/docs/src/sidebar.test.ts");
      addTest("apps/docs/src/heading-fragments.test.ts");
      continue;
    }
    if (file.startsWith("apps/docs/")) {
      docs = true;
      if (!SOURCE_FILE.test(file) && !file.endsWith("/package.json")) {
        addTest("apps/docs/src/sidebar.test.ts");
        addTest("apps/docs/src/heading-fragments.test.ts");
        continue;
      }
    }
    if (file.startsWith(".github/workflows/")) continue;
    if (file.startsWith("e2e/")) {
      if (!file.endsWith(".spec.ts")) addTest("playwright.config.test.ts");
      // The editor's typecheck covers the browser scenarios.
      if (SOURCE_FILE.test(file)) addEditorTypes();
      continue;
    }
    if (
      file === "playwright.config.ts" ||
      file === "playwright.webkit.config.ts" ||
      file === "playwright.config.test.ts"
    ) {
      addTest("playwright.config.test.ts");
      if (file !== "playwright.config.test.ts") addEditorTypes();
      continue;
    }
    if (file.startsWith("scripts/")) continue;
    if (isRepositoryMetadata(file)) continue;
    if (ROOT_STATIC_INPUT.test(file)) {
      allTypes = true;
      allTooling = true;
      continue;
    }

    const owner = workspace.find((pkg) => file.startsWith(`${pkg.path}/`));
    if (owner) packages.add(owner.name);
    else {
      allTypes = true;
      allTooling = true;
    }
  }

  if (allTypes) workspace.forEach((pkg) => packages.add(pkg.name));
  if (allTooling)
    for (const test of normalizedTests)
      if (
        test.startsWith("scripts/") &&
        !test.startsWith("scripts/distribution/")
      )
        toolingTests.add(test);

  return {
    packages: [...packages].sort(),
    unitTests: [...unitTests].sort(),
    toolingTests: [...toolingTests].sort(),
    distributionTests: [...distributionTests].sort(),
    docs,
  };
}
