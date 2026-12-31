import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./verify-unit-gate.mjs", import.meta.url));

/** The job's step: the script with the `needs` context GitHub would pass, as `toJSON(needs)` writes it. */
function gate(needs) {
  const result = spawnSync(process.execPath, [script], {
    env: {
      ...process.env,
      NODE_TEST_CONTEXT: undefined,
      NEEDS: typeof needs === "string" ? needs : JSON.stringify(needs, null, 2),
    },
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const need = (result) => ({ result, outputs: {} });
const allPassed = {
  "unit-packages": need("success"),
  "unit-editor-logic": need("success"),
  "unit-editor-dom": need("success"),
};

test("the unit check passes when every part of the unit work succeeded", () => {
  const { code, stdout, stderr } = gate(allPassed);
  assert.equal(code, 0, stderr);
  assert.equal(stdout, "unit-packages: success\nunit-editor-logic: success\nunit-editor-dom: success\n");
});

// Every result GitHub gives a needed job besides success, and one it does not.
for (const result of ["failure", "cancelled", "skipped", "neutral"]) {
  for (const part of Object.keys(allPassed)) {
    test(`the unit check fails when ${part} ended as ${result}`, () => {
      const { code, stderr } = gate({ ...allPassed, [part]: need(result) });
      assert.equal(code, 1);
      assert.equal(stderr, `The unit work did not pass: ${part} (${result}).\n`);
    });
  }
}

test("the unit check names every part that did not succeed", () => {
  const { code, stderr } = gate({
    "unit-packages": need("cancelled"),
    "unit-editor-logic": need("success"),
    "unit-editor-dom": need("failure"),
  });
  assert.equal(code, 1);
  assert.equal(stderr, "The unit work did not pass: unit-packages (cancelled), unit-editor-dom (failure).\n");
});

test("a part the job does not wait for cannot pass unseen", () => {
  const { "unit-editor-dom": dropped, ...rest } = allPassed;
  assert.equal(dropped.result, "success");
  const missing = gate(rest);
  assert.equal(missing.code, 1);
  assert.equal(missing.stderr, "The unit work did not pass: unit-editor-dom (missing).\n");
  // A need without a result, as an unknown shape of the context would be.
  const shapeless = gate({ ...allPassed, "unit-packages": {} });
  assert.equal(shapeless.code, 1);
  assert.match(shapeless.stderr, /unit-packages \(unknown\)/);
});

test("a need that is no unit part fails the check, whatever its result", () => {
  // A fourth part added to the workflow alone would be left out of the policy every waiter reads.
  const { code, stderr } = gate({ ...allPassed, "unit-extra": need("success") });
  assert.equal(code, 1);
  assert.equal(stderr, "The unit work did not pass: unit-extra (not a unit part).\n");
});

for (const [name, needs] of [
  ["no needs at all", {}],
  ["an empty context", ""],
  ["text that is not JSON", "success"],
  ["a list", [need("success"), need("success"), need("success")]],
  ["null", "null"],
]) {
  test(`the unit check fails on ${name}`, () => {
    const { code, stderr } = gate(needs);
    assert.equal(code, 1);
    assert.equal(
      stderr,
      "The unit work did not pass: unit-packages (missing), unit-editor-logic (missing), unit-editor-dom (missing).\n",
    );
  });
}

test("the unit check fails when the context is not set", () => {
  const result = spawnSync(process.execPath, [script], {
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, NEEDS: undefined },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
});
