/**
 * A module behind `import()`, kept out of the first bundle. The first call loads it; once it has loaded, a call gives the
 * module itself, since another `import()` of it costs a task turn. Calls made while it loads share the load, and one that
 * failed is not kept: the next call loads again.
 */
export function loadedModule<T extends object>(load: () => Promise<T>): () => T | Promise<T> {
  let loaded: T | undefined;
  let loading: Promise<T> | undefined;
  return () => loaded ?? (loading ??= load().then(
    (module) => { loaded = module; return module; },
    (error: unknown) => { loading = undefined; throw error; },
  ));
}
