import { allocatedBytesPerCall } from "../allocated-bytes.ts";

/** Prints what `allocatedBytesPerCall` reads for a few paths, in a process of its own whose V8 flags the test chooses. */
const view = { scale: 0.5, kept: 0.25 };
const sink = { value: null };
let at = 0, settled = 0;

const paths = {
  // V8 keeps a fraction bare in its object: code that is not optimised yet makes a number of 16 bytes at each read.
  fractions: () => { if (view.scale === view.kept) sink.value = view; },
  // As a path V8 optimises only after that many calls.
  settling: () => { settled += 1; if (settled < 24_000) sink.value = { settled, view }; },
  number: () => { at += 1; sink.value = at + 0.5; },
  object: () => { at += 1; sink.value = { at, view }; },
  string: () => { at += 1; sink.value = `view ${at & 1023} of a scene`; },
};

console.log(JSON.stringify(Object.fromEntries(Object.entries(paths).map(([name, run]) => [name, allocatedBytesPerCall(run)]))));
