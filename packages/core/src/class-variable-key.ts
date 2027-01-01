const PREFIX = "$";

/**
 * The key an object keeps a Class variable (or an Animation Graph's variable, on its component) under. The engine keeps
 * values of its own on the same object under plain names, such as an actor's `name`, `visible` and `ownerId` or a
 * component's `tickMode`; none of its keys starts with `$`, so a variable may have any name and shares nothing with them.
 * Compiled graphs hold the key as a constant.
 */
export const classVariableKey = (name: string): string => `${PREFIX}${name}`;

/** The variable a stored key is, by the name its Class gives it; null for a value of the engine's own. */
export const classVariableNameOf = (key: string): string | null => key.startsWith(PREFIX) ? key.slice(PREFIX.length) : null;
