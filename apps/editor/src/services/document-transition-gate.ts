export type DocumentTransition = {
  kind: "close-project" | "replace-project" | "close-document" | "replace-document";
  /** The open document that closes, or that the document being opened replaces. */
  documentId?: string;
};
export type BeforeDocumentTransition = (transition: DocumentTransition) => boolean | Promise<boolean>;

/** Parent document ownership stays headless; mounted session owners register holds. */
export class DocumentTransitionGate {
  private readonly handlers = new Map<BeforeDocumentTransition, ((transition: DocumentTransition) => boolean) | undefined>();
  /** `ends`: whether the handler would end its session for a transition, asked without running it. */
  register(handler: BeforeDocumentTransition, ends?: (transition: DocumentTransition) => boolean): () => void {
    this.handlers.set(handler, ends);
    return () => { this.handlers.delete(handler); };
  }
  endsSession(transition: DocumentTransition): boolean {
    return [...this.handlers.values()].some((ends) => ends?.(transition) === true);
  }
  check(transition: DocumentTransition): boolean | Promise<boolean> {
    const handlers = [...this.handlers.keys()];
    const next = (index: number): boolean | Promise<boolean> => {
      for (let cursor = index; cursor < handlers.length; cursor++) {
        const result = handlers[cursor]!(transition);
        if (typeof result === "boolean") {
          if (!result) return false;
        } else return result.then(allowed => allowed ? next(cursor + 1) : false);
      }
      return true;
    };
    return next(0);
  }
}
