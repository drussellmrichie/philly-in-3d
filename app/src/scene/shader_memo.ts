/**
 * Shader text, put together once for each combination and then remembered (reports/load_stalls.md). luma.gl joins a
 * program's sources, modules, and injections again for every layer made, and reads the result with several regular
 * expressions, though the tiles of one kind of layer all get the same text: about 0.7 s of the load on the reference
 * laptop. The text is a function of what goes in, so what is handed back is what luma.gl would have made; the layers
 * also share one copy of it.
 */
import { ShaderAssembler } from '@luma.gl/shadertools';

type Assemble = (props: Record<string, unknown>) => { vs: string; fs: string; [k: string]: unknown };

const ids = new WeakMap<object, number>();
let lastId = 0;
const idOf = (o: object): number => { let i = ids.get(o); if (!i) ids.set(o, i = ++lastId); return i; };

/** `make` with its answers kept. Two calls are the same when their sources, the modules themselves (by identity, in
 *  order), and every other option that reaches the text are. `state`: what the assembler adds of its own. */
export function memoAssemble(make: Assemble, state: () => string = () => ''): Assemble {
  const kept = new Map<string, Map<string, Map<string, ReturnType<Assemble>>>>();
  return props => {
    const { vs, fs, modules, platformInfo, defines, inject, pluginInjections, pluginVertexInputs, pluginVaryings, prologue, language } = props;
    if (typeof vs !== 'string' || typeof fs !== 'string') return make(props);
    // the device's features and limits lead back to the device and ask the graphics card when read: by identity
    const { features, limits, ...info } = (platformInfo ?? {}) as { features?: object; limits?: object };
    const rest = [state(), features ? idOf(features) : 0, limits ? idOf(limits) : 0, ((modules ?? []) as object[]).map(idOf).join(','),
      JSON.stringify([info, defines, inject, pluginInjections, pluginVertexInputs, pluginVaryings, prologue, language])].join('|');
    let byFs = kept.get(vs);
    if (!byFs) kept.set(vs, byFs = new Map());
    let byRest = byFs.get(fs);
    if (!byRest) byFs.set(fs, byRest = new Map());
    let hit = byRest.get(rest);
    if (!hit) byRest.set(rest, hit = make(props));
    return { ...hit };
  };
}

/** Remember what the page's assembler makes. Called once, before the first layer. */
export function memoShaders(): void {
  const a = ShaderAssembler.getDefaultShaderAssembler('glsl') as unknown as { assembleGLSLShaderPair: Assemble; _hookFunctions: unknown[]; _defaultModules: object[] };
  a.assembleGLSLShaderPair = memoAssemble(a.assembleGLSLShaderPair.bind(a),
    () => `${JSON.stringify(a._hookFunctions)}|${a._defaultModules.map(idOf).join(',')}`);
}
