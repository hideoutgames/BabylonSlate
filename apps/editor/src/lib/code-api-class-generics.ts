/**
 * The engine functions that take a class and give objects of it, declared generic for Code's IDE types: passed a
 * project class by name (`Engine.Actor.spawnActor(Minion)`), the result is typed as that class (`Minion`), so its
 * methods and fields type-check on it; passed any other class value (`Class`), it is `any` as before. Each is the
 * function's hand-written `declaration` (`NodeApiFunction.declaration`), with its parameters as the generated one
 * names them; nothing reads it at runtime.
 */
import type { NodeApi } from "@haptic/scripting";

/** A class value: a project class by name (its constructor's type) or any class pin value. */
const CLASS = "C extends Class | (abstract new (...args: any) => any) = Class";
/** The objects of `C`: its instances' type, or `any` for a class pin value. */
const INSTANCE = "(C extends abstract new (...args: any) => infer I ? I : any)";

/** Each generic function's declaration, by `Namespace.name`. */
export const CODE_API_CLASS_GENERICS: Readonly<Record<string, string>> = {
  "Actor.spawnActor": `spawnActor<${CLASS}>(classValue: C, transform?: any): Promise<${INSTANCE}>;`,
  "Actor.spawnActorDeferred": `spawnActorDeferred<${CLASS}>(classValue: C, transform?: any): Promise<${INSTANCE}>;`,
  "Actor.getAllActorsOfClass": `getAllActorsOfClass<${CLASS}>(classValue: C): Array<${INSTANCE}>;`,
  "Actor.getActorOfClass": `getActorOfClass<${CLASS}>(classValue: C): ${INSTANCE};`,
  "Casting.castToObject": `castToObject<${CLASS}>(object: any, classValue: C): ${INSTANCE};`,
  "Component.getFirstComponentOfType": `getFirstComponentOfType<${CLASS}>(classValue: C): ${INSTANCE};`,
  "Component.getAllComponentsOfType": `getAllComponentsOfType<${CLASS}>(classValue: C): Array<${INSTANCE}>;`,
  "Object.createObject": `createObject<${CLASS}>(classValue: C): ${INSTANCE};`,
  "Component.getComponent": `getComponent<${CLASS}>(target: any | undefined, classValue: C): ${INSTANCE};`,
  "Component.addComponent": `addComponent<${CLASS}>(target: any | undefined, classValue: C, transform?: any): ${INSTANCE};`,
  // The session has one Game Instance, of the project's class: name it to type the result (`getGameInstance<MyGame>()`).
  "GameInstance.getGameInstance": "getGameInstance<T = any>(): T;",
};

/**
 * The member forms (`this.getComponent(Gauge)`) of the generic functions that act on an object, without that object's
 * parameter, by `Namespace.name`: a hand-written declaration is text, so its Self parameter cannot be dropped.
 */
export const CODE_API_CLASS_MEMBER_GENERICS: Readonly<Record<string, string>> = {
  "Component.getComponent": `getComponent<${CLASS}>(classValue: C): ${INSTANCE};`,
  "Component.addComponent": `addComponent<${CLASS}>(classValue: C, transform?: any): ${INSTANCE};`,
};

/** `api` with the class-taking functions declared generic (`CODE_API_CLASS_GENERICS`). */
export function withClassGenerics(api: NodeApi): NodeApi {
  return {
    ...api,
    functions: api.functions.map((fn) => {
      const declaration = CODE_API_CLASS_GENERICS[`${fn.namespace}.${fn.name}`];
      return declaration ? { ...fn, declaration } : fn;
    }),
  };
}
