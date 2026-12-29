/** A view over an endless sea; the sun stands at azimuth 0 and `az` is how far the view looks away from it. */
export type Case = { name: string; sun: number; az: number; eye: number; far: number; water: boolean; fog?: boolean; matches?: boolean; density?: number; fov?: number; ground?: boolean; pitch?: number; mode?: "" | "A" | "B"; sky?: string };

const each = (sun: number, az: number, rest: Partial<Case> = {}): Case[] =>
  (["", "A", "B"] as const).map((mode) => ({ name: `sun${sun}-az${az}-${mode || "now"}${rest.fog === false ? "-nofog" : ""}`, sun, az, eye: 52, far: 1000, water: true, mode, ...rest }));

/** HORIZON=all adds the wider sweep; the first three are the pictures the user saw. */
export const CASES: Case[] = [
  ...each(35, 100, { fov: 50 }), ...each(20, 60, { fov: 50 }), ...each(8, 60, { fov: 50 }),
  ...(process.env.HORIZON === "all" ? [...each(8, 15, { fov: 50 }), ...each(20, 100, { fog: false }), ...[60, 35, 20, 8].flatMap((sun) => [15, 60, 100, 170].flatMap((az) => each(sun, az).map((c) => ({ ...c, name: `sweep-${c.name}` }))))] : []),
];
