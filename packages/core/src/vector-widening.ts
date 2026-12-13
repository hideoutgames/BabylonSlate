/**
 * The one rule for fitting a number list to another width, wherever a value widens or narrows: a Material wire or
 * pin default, a Material, Global or Particle Parameter changing type, a graph pin's literal.
 *
 * - One number (a scalar) fills every component, the fourth included.
 * - A narrower vector keeps its components; an added x, y or z is 0 and an added fourth component (w, alpha) is 1,
 *   so a position stays where it was and a colour stays opaque.
 * - A wider vector drops its trailing components.
 *
 * An empty list is a vector with no components: (0, 0, 0, 1) at width 4.
 */
export function fitVectorComponents(value: readonly number[], width: number): number[] {
  if (value.length === 1) return Array.from({ length: width }, () => value[0]!);
  return Array.from({ length: width }, (_, index) => index < value.length ? value[index]! : index === 3 ? 1 : 0);
}
