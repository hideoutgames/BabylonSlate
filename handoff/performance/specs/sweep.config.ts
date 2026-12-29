import base from "../playwright.perf.config";
export default { ...base, testDir: ".", testMatch: /sweep-(?:editor|diag|names)\.spec\.ts$/, globalSetup: "./verify-test-server.ts", outputDir: "../test-results/sweep", reporter: [["list"]] };
