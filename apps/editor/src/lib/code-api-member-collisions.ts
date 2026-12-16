/**
 * Engine member names a Code class does not get on `this`, because the name is taken: by the base API every Code class
 * has (`self`, `destroy`, lifecycle and overridable members…) or by another engine member of the same base. The
 * function stays reachable under `Engine.*`. `code-api-members.test.ts` keeps this table equal to what the members
 * actually collide with, so a new collision is a decision.
 */
export const CODE_API_MEMBER_COLLISIONS: Readonly<Record<string, string>> = {
  // The 2D Painter Actor's forwarded Move To (a path's start point) yields to the Actor's navigation Move To.
  moveTo: "another engine member of 2DPainterActor",
};
