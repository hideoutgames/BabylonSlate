import type { BrowserContext, Page } from "@playwright/test";

/**
 * One text change of a shader's source, by plain text or a pattern; every place that holds `find` changes. `from` is a
 * pattern in the program's other shader whose first group stands for `@` in `find` and `replace`: a varying only named there.
 */
export interface ShaderEdit { find: string; replace: string; regex?: boolean; stage?: "vertex" | "fragment"; from?: string }

type Trial = { apply(edits: ShaderEdit[]): { programs: number; missing: string[]; errors: string[] } };

/**
 * Lets a page draw with edited shaders and go back, without a rebuild or a reload, so two versions of one shader can be
 * pictured and timed on the same frame. It keeps every program's own source and, for the programs an edit changes, links
 * the edited source into the same program object: its uniforms' values, blocks and attribute places are carried over, and
 * the locations the engine holds are answered with the new ones. Programs linked later take the edits in force.
 */
export async function installShaderTrial(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const own = { ...Object.fromEntries(Object.getOwnPropertyNames(proto).filter((name) => typeof Object.getOwnPropertyDescriptor(proto, name)!.value === "function").map((name) => [name, proto[name]!])) };
    const sources = new WeakMap<WebGLShader, string>();
    const programs = new Map<WebGLProgram, WebGL2RenderingContext>();
    const places = new WeakMap<WebGLProgram, Array<{ location: WebGLUniformLocation; name: string }>>();
    const moved = new WeakMap<WebGLUniformLocation, WebGLUniformLocation>();
    let edits: ShaderEdit[] = [];
    const stage = (source: string) => /\bgl_Position\b/.test(source) ? "vertex" : "fragment";
    const holds = (source: string, edit: ShaderEdit) => (!edit.stage || edit.stage === stage(source)) && (edit.regex ? new RegExp(edit.find).test(source) : source.includes(edit.find));
    const named = (list: ShaderEdit[], siblings: string[]) => list.flatMap((edit) => {
      if (!edit.from) return [edit];
      const name = siblings.map((text) => new RegExp(edit.from!).exec(text)?.[1]).find(Boolean);
      return name ? [{ ...edit, find: edit.find.split("@").join(name), replace: edit.replace.split("@").join(name) }] : [];
    });
    const edited = (source: string, siblings: string[] = []) => named(edits, siblings).reduce((text, edit) => !holds(text, edit) ? text : edit.regex ? text.replace(new RegExp(edit.find, "g"), edit.replace) : text.split(edit.find).join(edit.replace), source);
    proto.shaderSource = function (this: WebGL2RenderingContext, ...args) {
      sources.set(args[0] as WebGLShader, args[1] as string);
      return own.shaderSource!.call(this, args[0], edited(args[1] as string));
    };
    proto.linkProgram = function (this: WebGL2RenderingContext, ...args) {
      programs.set(args[0] as WebGLProgram, this);
      return own.linkProgram!.apply(this, args);
    };
    proto.deleteProgram = function (this: WebGL2RenderingContext, ...args) {
      programs.delete(args[0] as WebGLProgram);
      return own.deleteProgram!.apply(this, args);
    };
    proto.getUniformLocation = function (this: WebGL2RenderingContext, ...args) {
      const location = own.getUniformLocation!.apply(this, args) as WebGLUniformLocation | null;
      if (location) {
        const list = places.get(args[0] as WebGLProgram) ?? [];
        list.push({ location, name: args[1] as string });
        places.set(args[0] as WebGLProgram, list);
      }
      return location;
    };
    for (const name of Object.keys(own)) if (/^uniform(\d|Matrix)/.test(name)) proto[name] = function (this: WebGL2RenderingContext, ...args) {
      const location = args[0] as WebGLUniformLocation | null;
      if (location) args[0] = moved.get(location) ?? location;
      return own[name]!.apply(this, args);
    };
    const relink = (gl: WebGL2RenderingContext, program: WebGLProgram): string | null => {
      const values: Array<{ name: string; type: number; value: unknown }> = [];
      const uniforms = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
      const indices = Array.from({ length: uniforms }, (_, index) => index);
      const blocks = uniforms ? gl.getActiveUniforms(program, indices, gl.UNIFORM_BLOCK_INDEX) as number[] : [];
      for (const index of indices) {
        if (blocks[index]! >= 0) continue;
        const info = gl.getActiveUniform(program, index)!;
        for (let at = 0; at < info.size; at += 1) {
          const name = info.size > 1 || info.name.endsWith("[0]") ? info.name.replace(/\[0\]$/, `[${at}]`) : info.name;
          const location = own.getUniformLocation!.call(gl, program, name) as WebGLUniformLocation | null;
          if (location) values.push({ name, type: info.type, value: gl.getUniform(program, location) });
        }
      }
      const bindings = Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS) as number }, (_, index) => ({
        name: gl.getActiveUniformBlockName(program, index)!, point: gl.getActiveUniformBlockParameter(program, index, gl.UNIFORM_BLOCK_BINDING) as number,
      }));
      for (let index = 0; index < (gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES) as number); index += 1) {
        const name = gl.getActiveAttrib(program, index)!.name, place = gl.getAttribLocation(program, name);
        if (place >= 0) gl.bindAttribLocation(program, place, name);
      }
      const all = (gl.getAttachedShaders(program) ?? []).map((shader) => sources.get(shader) ?? "");
      for (const old of gl.getAttachedShaders(program) ?? []) {
        const next = gl.createShader(gl.getShaderParameter(old, gl.SHADER_TYPE) as number)!;
        const source = sources.get(old)!;
        sources.set(next, source);
        own.shaderSource!.call(gl, next, edited(source, all));
        gl.compileShader(next);
        if (!gl.getShaderParameter(next, gl.COMPILE_STATUS)) return gl.getShaderInfoLog(next) ?? "compile failed";
        gl.detachShader(program, old);
        gl.attachShader(program, next);
      }
      own.linkProgram!.call(gl, program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return gl.getProgramInfoLog(program) ?? "link failed";
      const current = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      gl.useProgram(program);
      for (const { name, point } of bindings) {
        const index = gl.getUniformBlockIndex(program, name);
        if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, index, point);
      }
      for (const { name, type, value } of values) {
        const location = own.getUniformLocation!.call(gl, program, name);
        if (!location) continue;
        const call = (method: string, ...args: unknown[]) => own[method]!.call(gl, location, ...args);
        if (value instanceof Float32Array) {
          if (type === gl.FLOAT_MAT4) call("uniformMatrix4fv", false, value);
          else if (type === gl.FLOAT_MAT3) call("uniformMatrix3fv", false, value);
          else if (type === gl.FLOAT_MAT2) call("uniformMatrix2fv", false, value);
          else call(`uniform${value.length}fv`, value);
        } else if (value instanceof Uint32Array) call(`uniform${value.length}uiv`, value);
        else if (value instanceof Int32Array) call(`uniform${value.length}iv`, value);
        else if (Array.isArray(value)) call(`uniform${value.length}iv`, value.map(Number));
        else if (type === gl.FLOAT) call("uniform1f", value);
        else if (type === gl.UNSIGNED_INT) call("uniform1ui", value);
        else call("uniform1i", Number(value));
      }
      for (const place of places.get(program) ?? []) {
        const next = own.getUniformLocation!.call(gl, program, place.name) as WebGLUniformLocation | null;
        if (next) moved.set(place.location, next);
      }
      gl.useProgram(current);
      return null;
    };
    (globalThis as unknown as { __hapticShaderTrial: Trial }).__hapticShaderTrial = {
      apply(next) {
        const before = edits, touched = [...before, ...next], errors: string[] = [], missing = new Set(next.filter((edit) => !edit.from));
        edits = next;
        let count = 0;
        for (const [program, gl] of programs) {
          const texts = (gl.getAttachedShaders(program) ?? []).map((shader) => sources.get(shader) ?? "");
          for (const text of texts) for (const edit of missing) if (holds(text, edit)) missing.delete(edit);
          if (!texts.some((text) => touched.some((edit) => !edit.from && holds(text, edit)))) continue;
          const error = relink(gl, program);
          count += 1;
          if (error) errors.push(error.slice(0, 600));
        }
        return { programs: count, missing: [...missing].map((edit) => edit.find), errors: [...new Set(errors)] };
      },
    };
  });
}

/** Draws with `edits` from now on (none: the engine's own shaders); false, and logged, on text no program holds or source that does not compile. */
export async function tryShaders(page: Page, edits: ShaderEdit[]): Promise<boolean> {
  const result = await page.evaluate((next) => (globalThis as unknown as { __hapticShaderTrial: Trial }).__hapticShaderTrial.apply(next), edits);
  // Said rather than thrown: a plan's other pictures are still worth taking.
  if (result.missing.length || result.errors.length) console.log(`Shader trial: ${JSON.stringify(result)}`);
  return !result.missing.length && !result.errors.length;
}
