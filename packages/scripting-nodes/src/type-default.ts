import { defaultValueLiteral, type CodegenContext, type PinType } from "@haptic/scripting";

/** The value a missing `type` reads as (`CodegenContext.defaultLiteral`), or the type's own default without a compile. */
export function missingValue(ctx: Pick<CodegenContext, "defaultLiteral">, type: PinType): string {
  return ctx.defaultLiteral?.(type) ?? defaultValueLiteral(type);
}
