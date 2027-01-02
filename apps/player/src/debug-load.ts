import { INFINITE_LOOP_DIAGNOSTIC_CODE } from "@haptic/debugger";

export function shouldHaltPlayerOnDiagnostic(code: unknown): boolean {
  return code === INFINITE_LOOP_DIAGNOSTIC_CODE;
}
