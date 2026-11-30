import { highlightTree } from "@lezer/highlight";
import type { ReactNode } from "react";
import { codeHighlight, codeLanguage, glslLanguage } from "./code-highlighting";
import { codePreviewText } from "./code-preview-text";

/** Static spans: graph nodes never allocate an editable CodeMirror view. */
export function GlslCodePreview({ value, language = "glsl" }: { value: string; language?: "glsl" | "typescript" }) {
  const code = codePreviewText(value);
  const spans: ReactNode[] = [];
  let offset = 0;
  highlightTree((language === "glsl" ? glslLanguage : codeLanguage(true).language).parser.parse(code), codeHighlight, (from, to, className) => {
    if (from > offset) spans.push(code.slice(offset, from));
    spans.push(<span key={from} className={className}>{code.slice(from, to)}</span>);
    offset = to;
  });
  spans.push(code.slice(offset));
  return <pre className="m-0 w-full overflow-hidden whitespace-pre text-left font-mono text-xs leading-5" data-testid={language === "glsl" ? "glsl-code-preview" : "ts-code-preview"}><code>{spans}</code></pre>;
}
