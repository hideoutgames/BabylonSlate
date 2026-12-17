type LockCallback<T> = (lock: { name: string } | null) => T | PromiseLike<T>;

interface Grant {
  client: string;
  run: () => void;
  reject: (error: unknown) => void;
  /** Set once the lock was taken from this grant (`steal`) or its document was destroyed. */
  gone: boolean;
}

const abortError = () => new DOMException("The request was aborted.", "AbortError");

/**
 * Origin-wide `navigator.locks` double. Exclusive locks are granted in request
 * order; `ifAvailable` gets a null lock while the name is held or queued; a
 * request settles only after its lock is released; a `signal` withdraws a
 * request still waiting (rejecting with `AbortError`); `steal` takes a held
 * lock at once, and the holder's request rejects with `AbortError`, as in
 * browsers. Every adapter sharing one instance behaves as a tab of the same
 * origin. `client` names the document making requests (a tab), and
 * `destroyClient` frees its locks and queued requests the way the browser does
 * when that document goes away (closed, crashed or reloaded).
 */
export function createFakeWebLocks() {
  const held = new Map<string, Grant>();
  const queues = new Map<string, Grant[]>();
  const pump = (name: string) => {
    if (held.has(name)) return;
    const next = queues.get(name)?.shift();
    if (!next) return;
    held.set(name, next);
    next.run();
  };
  const manager = {
    /** The document the next requests come from. */
    client: "tab",
    async request<T>(
      name: string,
      optionsOrCallback: { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal } | LockCallback<T>,
      maybeCallback?: LockCallback<T>,
    ): Promise<T> {
      const options = typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
      const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback!;
      const queue = queues.get(name) ?? [];
      queues.set(name, queue);
      if (options.ifAvailable && (held.has(name) || queue.length > 0)) return callback(null);
      if (options.signal?.aborted) throw abortError();
      return new Promise<T>((resolve, reject) => {
        const grant: Grant = {
          client: manager.client,
          gone: false,
          reject,
          run: () => {
            Promise.resolve()
              .then(() => callback({ name }))
              .then(
                (value) => {
                  if (grant.gone) return;
                  held.delete(name);
                  resolve(value);
                  pump(name);
                },
                (error: unknown) => {
                  if (grant.gone) return;
                  held.delete(name);
                  reject(error);
                  pump(name);
                },
              );
          },
        };
        options.signal?.addEventListener("abort", () => {
          const index = queue.indexOf(grant);
          if (index < 0) return;
          queue.splice(index, 1);
          reject(abortError());
        }, { once: true });
        if (options.steal) {
          const holder = held.get(name);
          if (holder) {
            holder.gone = true;
            held.delete(name);
            holder.reject(abortError());
          }
          queue.unshift(grant);
        } else {
          queue.push(grant);
        }
        pump(name);
      });
    },
    /** The document `client` went away: the browser drops its queued requests and frees the locks it held. */
    destroyClient(client: string): void {
      for (const [name, queue] of queues) {
        queues.set(name, queue.filter((grant) => grant.client !== client));
        const holder = held.get(name);
        if (holder?.client !== client) continue;
        holder.gone = true;
        held.delete(name);
        pump(name);
      }
    },
  };
  return manager;
}
