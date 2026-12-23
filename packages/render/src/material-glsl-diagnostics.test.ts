import { describe, expect, it } from "vitest";
import { customGlslFunctionName, materialGlslDiagnostic, materialGlslDiagnostics } from "./material-glsl-diagnostics";
import type { MaterialOperation } from "@haptic/shader-graph";

describe("Custom GLSL source diagnostics", () => {
  it("maps driver lines into an inlined function without colliding with sanitized node IDs", () => {
    expect(customGlslFunctionName("call/node")).not.toBe(customGlslFunctionName("call_node"));
    const operation: MaterialOperation = { id: "call/node", nodeType: "custom.glsl", resolvedType: "float", inputs: {}, properties: { body: "float x = 1.0;\nreturn Bad;" }, source: { nodeId: "node", callPath: ["call"] } };
    const effect = { vertexSourceCode: "", fragmentSourceCode: `header\n// CUSTOM_BODY_${customGlslFunctionName(operation.id)}\nfloat x = 1.0;\nreturn Bad;\n}` };
    expect(materialGlslDiagnostic("ERROR: 0:4: unknown identifier", [operation], effect)).toMatchObject({ nodeId: "call/node", line: 2, stage: "fragment" });
    expect(materialGlslDiagnostic("Link error", [operation], effect).line).toBeUndefined();
    const released = { ...effect, defines: "#define TEST", getPipelineContext: () => null };
    expect(materialGlslDiagnostic("FRAGMENT SHADER ERROR: 0:5: unknown identifier", [operation], released)).toMatchObject({ line: 2, stage: "fragment" });
  });

  it("gives each shader error its own row at its own line, without the driver's summary or JS frames", () => {
    const operation: MaterialOperation = { id: "glsl", nodeType: "custom.glsl", resolvedType: "vec3", inputs: {}, properties: { body: "float x = Missing;\nreturn A * Undefined;" }, source: { nodeId: "glsl", callPath: [] } };
    const effect = { vertexSourceCode: "", fragmentSourceCode: `header\n// CUSTOM_BODY_${customGlslFunctionName("glsl")}\nfloat x = Missing;\nreturn A * Undefined;\n}` };
    const stack = [
      "Error: FRAGMENT SHADER ERROR: 0:3: 'Missing' : undeclared identifier",
      "ERROR: 0:4: 'Undefined' : undeclared identifier",
      "ERROR: 0:4: 'Undefined' : undeclared identifier",
      "WARNING: 0:9: unused variable",
      "ERROR: 3 compilation errors.  No code generated.",
      "",
      "    at Effect._processCompilationErrors (http://localhost/index.js:1:1)",
      "    at Effect._prepareEffect (http://localhost/index.js:2:2)",
    ].join("\n");
    expect(materialGlslDiagnostics(stack, [operation], effect)).toEqual([
      { code: "material.compile.glsl", severity: "error", nodeId: "glsl", stage: "fragment", line: 1, message: "Fragment GLSL, line 1: 'Missing' : undeclared identifier" },
      { code: "material.compile.glsl", severity: "error", nodeId: "glsl", stage: "fragment", line: 2, message: "Fragment GLSL, line 2: 'Undefined' : undeclared identifier" },
    ]);
    // Without a source to map to, each row keeps the stage and the driver's line.
    expect(materialGlslDiagnostics(stack, [operation]).map((row) => row.message)).toEqual([
      "FRAGMENT SHADER ERROR: 0:3: 'Missing' : undeclared identifier",
      "FRAGMENT SHADER ERROR: 0:4: 'Undefined' : undeclared identifier",
    ]);
    // A link error has no line to split at: one row holds the log.
    expect(materialGlslDiagnostics("Error: Too many varyings\n    at link (http://localhost/index.js:1:1)", [operation]).map((row) => row.message)).toEqual(["Too many varyings"]);
  });
});
