/**
 * The loads under way that rely on what others hold: every asset they asked for was ready when they asked, such as a
 * spawned actor's own hold on a Class the spawner's load or a Scene had made ready. Whoever releases sources waits for
 * the ones under way then. Released earlier, the host would drop the live actor's Behaviour Tree, Animation Graph and
 * data and send them again, so its AI would start over and its animation would stand still meanwhile.
 *
 * The game worker waits so before it releases a load or a Scene's sources (`RuntimeAssetPreloads`), and the hosts
 * before they release the first Scene's.
 */
export class ReliantLoads {
  private readonly loading = new Set<string>();
  private readonly waiting = new Set<{ loads: Set<string>; run: () => void }>();

  begin(id: string): void { this.loading.add(id); }

  /** The load `id` holds its assets itself now, failed or was released. */
  settle(id: string): void {
    if (!this.loading.delete(id)) return;
    for (const entry of [...this.waiting]) {
      if (!entry.loads.delete(id) || entry.loads.size || !this.waiting.delete(entry)) continue;
      entry.run();
    }
  }

  /** Runs `run` once every reliant load under way now has settled: at once when there is none. */
  after(run: () => void): void {
    if (this.loading.size) this.waiting.add({ loads: new Set(this.loading), run });
    else run();
  }

  /** The session ends: nothing waits any more. */
  clear(): void {
    this.loading.clear();
    const waiting = [...this.waiting];
    this.waiting.clear();
    for (const { run } of waiting) run();
  }
}
