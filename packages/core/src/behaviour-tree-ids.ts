/** IR class ids and authoring aliases (BTTask_Wait → bt.task.wait). */
export const BT_CLASS_ALIASES: Record<string, string> = {
  BTTask_Wait: "bt.task.wait",
  BTTask_MoveTo: "bt.task.moveTo",
  BTTask_MoveToBlackboardKey: "bt.task.moveToBlackboardKey",
  BTTask_RotateToFace: "bt.task.rotateToFace",
  BTTask_PlayAnimation: "bt.task.playAnimation",
  BTTask_PlaySound: "bt.task.playSound",
  BTTask_SetBlackboardValue: "bt.task.setBlackboard",
  BTDecorator_Loop: "bt.decorator.loop",
  BTDecorator_Cooldown: "bt.decorator.cooldown",
  BTDecorator_TimeLimit: "bt.decorator.timeLimit",
  BTDecorator_BlackboardIsSet: "bt.decorator.blackboardIsSet",
  BTDecorator_CompareBlackboardValue: "bt.decorator.compareBlackboardValue",
  BTService_SetBlackboardValue: "bt.service.setBlackboard",
};

const BUILTIN_BEHAVIOUR_TREE_CLASS_IDS = new Set([
  ...Object.keys(BT_CLASS_ALIASES),
  ...Object.values(BT_CLASS_ALIASES),
  "bt.composite.selector",
  "bt.composite.sequence",
  "bt.composite.parallel",
  "bt.task.succeed",
  "bt.task.fail",
]);

/** What to say of a missing parent Class when it is a composite, which are built in, so that no Class extends one; null for any other. */
export function customCompositeError(parentClassId: string): string | null {
  return parentClassId === "BTComposite" ? "Behaviour Tree composites cannot be custom." : null;
}

/** Exact native BT identities; custom classes still require catalog resolution. */
export function isBuiltinBehaviourTreeClassId(classId: string): boolean {
  return BUILTIN_BEHAVIOUR_TREE_CLASS_IDS.has(classId);
}
