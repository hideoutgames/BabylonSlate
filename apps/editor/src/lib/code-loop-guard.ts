/**
 * The infinite-loop guard in a compiled Code module: `<scope>.loop();` first in every iteration of every loop the
 * source writes (`while`, `do … while`, `for`, `for … in`, `for … of`, `for await`, labelled or not, at any depth), the
 * check a graph's loop runs (`CodeApiScope.loop` in the runtime). A braced body gets it after its `{`; any other body
 * (a single statement, `;`) is braced around it, which keeps its meaning: a loop body is never a declaration.
 *
 * The edits are insertions into the stripped source with no line break, so every authored line keeps its line; the
 * caller rewrites each line's column map so an error on it still names the authored column (`insertMapped`).
 */

/** An acorn node, as far as these edits read it. */
type AstNode = { type: string; start: number; end: number } & Record<string, unknown>;

/** Text inserted at a stripped-source offset; a stack frame inside it maps to the authored column of `mapTo`. */
export interface CodeSourceEdit {
  at: number;
  text: string;
  /** A closer: at one offset, closers go left of openers, inner closers left of outer ones. */
  close?: boolean;
  /** The stripped offset whose authored column the inserted text maps to (default `at`). */
  mapTo?: number;
}

const LOOPS: ReadonlySet<string> = new Set(["WhileStatement", "DoWhileStatement", "ForStatement", "ForInStatement", "ForOfStatement"]);

function isNode(value: unknown): value is AstNode {
  return value !== null && typeof value === "object" && typeof (value as { type?: unknown }).type === "string";
}

/**
 * The guard's edits for every loop in `program` (acorn, over `stripped`), outer loops before the loops inside them.
 * A guard maps to its loop's keyword when the body opens on that line, so an infinite-loop report points at the loop.
 */
export function codeLoopGuardEdits(program: unknown, stripped: string, scope: string): CodeSourceEdit[] {
  const edits: CodeSourceEdit[] = [];
  const check = `${scope}.loop();`;
  const visit = (node: AstNode): void => {
    if (LOOPS.has(node.type) && isNode(node.body)) {
      const body = node.body;
      const at = body.type === "BlockStatement" ? body.start + 1 : body.start;
      const mapTo = stripped.slice(node.start, at).includes("\n") ? at : node.start;
      if (body.type === "BlockStatement") {
        edits.push({ at, text: check, mapTo });
      } else {
        edits.push({ at, text: `{${check}`, mapTo }, { at: body.end, text: "}", close: true });
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "loc") continue;
      if (Array.isArray(child)) {
        for (const entry of child) if (isNode(entry)) visit(entry);
      } else if (isNode(child)) {
        visit(child);
      }
    }
  };
  if (isNode(program)) visit(program);
  return edits;
}

/**
 * `source` with `edits` inserted (offsets into `source`), and `columns` (one authored column per character of
 * `source`, newlines included) carried along: each inserted character takes the column of its edit's `mapTo`. Edits
 * list outer spans before the spans inside them; at one offset the result reads: closers (inner first), then openers
 * (outer first).
 */
export function insertMapped(
  source: string,
  edits: readonly CodeSourceEdit[],
  columns: readonly number[],
): { text: string; columns: number[] } {
  const columnAt = (offset: number): number =>
    offset < columns.length && source[offset] !== "\n" ? columns[offset]! : offset > 0 ? columns[offset - 1]! + 1 : 1;
  // Each insertion lands left of those made before it at the same offset: openers inner first, then closers outer
  // first, so the closers end up left of the openers.
  const ordered = edits.map((edit, index) => ({ ...edit, index, column: columnAt(edit.mapTo ?? edit.at) }))
    .sort((a, b) => {
      if (a.at !== b.at) return b.at - a.at;
      const aClose = a.close === true;
      if (aClose !== (b.close === true)) return aClose ? 1 : -1;
      return aClose ? a.index - b.index : b.index - a.index;
    });
  let text = source;
  const out = [...columns];
  for (const edit of ordered) {
    text = text.slice(0, edit.at) + edit.text + text.slice(edit.at);
    out.splice(edit.at, 0, ...Array<number>(edit.text.length).fill(edit.column));
  }
  return { text, columns: out };
}
