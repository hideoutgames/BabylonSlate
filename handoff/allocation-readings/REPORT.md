# Allocation tests on a slow runner

Branch `agent/allocation-readings-s15n`, one commit on `main` (`01265dab23`). Head: `7c001fc227`. No limit in any use of the helper is changed.

## What the 14 bytes are

Your reading was right about the cause: the optimised code comes late. The number itself is a mix.

- `liveSceneEffectsKey` reads two fractions from objects (`resolutionScale` and the kept `scale`). V8 keeps a fraction bare in its object, and code that is not optimised yet makes a number of 16 bytes at each read. So it allocates **32 bytes a call until it is optimised, and nothing after**.
- I measured this in the test's own file without any load: with V8's optimiser off, every reading is 32.1; with it on, readings go from 32.1 to 0.1.
- 14.26 then fits one reading during which the optimised code arrived, after about 44% of its calls. That last step is my conclusion, as the failed run printed only the one number.
- Coverage is not the cause: the value is the same with it and without.

With the optimiser off, 10 tests fail, in five places: this one, `reflection-probes.test.ts:211` (240 bytes), `frame-allocations.test.ts:137` (4,154) and `:148` (480), and `kinematic-moves-allocations.test.ts` (5 to 13 times its usual). The other uses read the same either way or are not near their limit.

## What the helper does now

1. **It waits for V8's compiler thread before each reading**, and puts the finished code in place. That is `%FinalizeOptimization()`, which V8's own tests use. How far V8 is then depends on the number of calls, not on the machine.
2. **It reads a path that still allocates again**, in rounds of nine readings, until a round reads no less than the one before, five rounds at most. Some paths are optimised only after 15,000 calls and more. A path that reads under 1 byte stops after the first round.

Two things that did not work: warming until a reading stops falling, alone, because a late optimiser gives the same flat readings as a regression; and turning off the compiler thread while the test runs, because V8 decides that at its start.

## Proof

- **The helper's own test** runs it in a process whose compiler is held back by 1.5 s for each function (`--concurrent-recompilation-delay`). The old helper reads 32.12 there for two fractions, and the test fails; the new one reads 0.12.
- In the same process a number made each call still reads 16 bytes, an object 40 and a string 56. So the other direction holds too, below the 40 you asked for.
- A path that stops allocating only after 24,000 calls passes, and fails with one round.
- **All uses**, with the compiler 100 ms late: 272 tests passed, with coverage and without, and the values are those of a compiler in time.
- **A real regression:** I made `liveSceneEffectsKey` write its key each call (192 bytes) and then make an object each call (40 bytes). The test that flaked fails for both.

## Cost and risk

- The files that use the helper took 83 s instead of 77 s with coverage, one run each.
- `%FinalizeOptimization()` is no public interface of Node. If a later version drops it, every allocation test fails at once with a syntax error, not quietly.

Checks at `7c001fc227`: unit tests 14 files, 342 passed (all uses, the helper, test-kit and the three standing files); tooling 315 passed; types of test-kit, ESLint and hygiene clean. `testing.md` has the rule. Only Verify shows it on the real runners.
