// Lets Node run this handoff's calculations straight from the repository's TypeScript, whose imports name no extension:
// node --import ./handoff/asset-pipeline/run-ts.mjs <file>.ts
import { registerHooks } from "node:module";
registerHooks({
  resolve(name, context, next) {
    try { return next(name, context); }
    catch (error) { if (name.startsWith(".")) return next(`${name}.ts`, context); throw error; }
  },
});
