// The memory of an iPad app's web view processes, which no page and no app can read itself: Xcode's `xctrace` and its
// Activity Monitor instrument. A page that fills this memory shows nothing in its own counters.
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCHEMA = "activity-monitor-process-live";
const WEB_PROCESS = /^com\.apple\.WebKit\.(WebContent|GPU)\b/;

function runXctrace(args) {
  return new Promise((resolve, reject) => {
    execFile("xcrun", ["xctrace", ...args], { maxBuffer: 256 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim().split("\n").at(-1) || error.message));
      else resolve(stdout);
    });
  });
}

/** The rows of an exported trace table as `{ column: { text, fmt } }`: an element met again is only a `ref` to its first. */
function tableRows(xml) {
  const columns = [...xml.matchAll(/<mnemonic>([^<]*)<\/mnemonic>/g)].map((match) => match[1]);
  const known = new Map();
  const rows = [];
  const stack = [];
  let row = null;
  for (const [, closing, name, attributes, empty, text] of xml.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (text !== undefined) {
      if (stack.length > 0) stack.at(-1).text += text;
      continue;
    }
    if (name === "row") {
      if (closing) { rows.push(Object.fromEntries(columns.map((column, index) => [column, row[index]]))); row = null; } else row = [];
      continue;
    }
    if (!row) continue;
    if (closing) { stack.pop(); continue; }
    const attribute = (key) => new RegExp(`\\b${key}="([^"]*)"`).exec(attributes)?.[1];
    const element = known.get(attribute("ref")) ?? { text: "", fmt: attribute("fmt") ?? "" };
    if (attribute("id")) known.set(attribute("id"), element);
    if (stack.length === 0) row.push(element);
    if (!empty) stack.push(element);
  }
  return rows;
}

/** The last footprint of each WebKit web content and GPU process in an exported table, in bytes; no other process. */
export function webFootprints(xml) {
  const latest = new Map();
  for (const row of tableRows(xml)) {
    const kind = WEB_PROCESS.exec(row.process?.fmt ?? "")?.[1];
    const pid = Number(row.pid?.text);
    const bytes = Number(row["memory-physical-footprint"]?.text);
    if (kind && pid > 0 && bytes > 0) latest.set(pid, { kind: kind === "GPU" ? "gpu" : "web", pid, bytes });
  }
  return [...latest.values()];
}

/** Records a few seconds of the iPad's processes and returns `webFootprints`. */
export async function readWebFootprints(deviceId, { run = runXctrace } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "haptic-xctrace-"));
  const trace = join(directory, "memory.trace");
  try {
    await run(["record", "--template", "Activity Monitor", "--device", deviceId, "--all-processes", "--time-limit", "3s", "--no-prompt", "--output", trace]);
    return webFootprints(await run(["export", "--input", trace, "--xpath", `/trace-toc/run[@number="1"]/data/table[@schema="${SCHEMA}"]`]));
  } catch (error) {
    throw new Error(error.message.replaceAll(deviceId, "the iPad"), { cause: error });
  } finally {
    // The trace lists every process of the iPad: it is never kept.
    await rm(directory, { recursive: true, force: true });
  }
}

/** A process has settled this long after its first sample; what it takes before is its load. */
const SETTLE_SECONDS = 60;

/**
 * How fast `samples` (`{ seconds, pid, bytes }`) grow, in MiB a minute: the least-squares slope of the process sampled
 * longest, past its first minute. Null with fewer than three such samples.
 */
export function growthPerMinute(samples) {
  const byProcess = Map.groupBy(samples, (sample) => sample.pid);
  const longest = [...byProcess.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  const settled = longest.filter((sample) => sample.seconds - longest[0].seconds >= SETTLE_SECONDS);
  if (settled.length < 3) return null;
  const mean = (read) => settled.reduce((sum, sample) => sum + read(sample), 0) / settled.length;
  const [x, y] = [mean((sample) => sample.seconds / 60), mean((sample) => sample.bytes / 1048576)];
  const spread = settled.reduce((sum, sample) => sum + (sample.seconds / 60 - x) ** 2, 0);
  return settled.reduce((sum, sample) => sum + (sample.seconds / 60 - x) * (sample.bytes / 1048576 - y), 0) / spread;
}
