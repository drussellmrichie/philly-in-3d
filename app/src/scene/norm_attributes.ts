/**
 * deck.gl feeds two of its attributes to the shader as plain whole numbers: the path layer's `instanceTypes` (bytes) and
 * the polygon walls' `instanceVertexValid` (shorts). On Windows (ANGLE on D3D11) the conversion to float is written into
 * the shader, so the browser compiles such a program again at its first draw, one at a time and with the whole page
 * waiting, where the program it built in the background at the link fits every float and normalized format. Over the load
 * that came to 6 to 10 s (reports/load_stalls.md, "Shaders compiled at the first draw").
 *
 * Here both go to the GPU normalized (the same bytes, read as 0 to 1) and the shader multiplies them back to the whole
 * number, so what is drawn does not change. An attribute of our own gets the same through `wholeNumber`.
 */
import { PathLayer, SolidPolygonLayer } from '@deck.gl/layers';

/** GLSL, after `name`'s declaration: every later use of it reads the whole number back (`max` 255 for bytes, 65535 for
 *  shorts). A macro does not expand its own name again. */
export const wholeNumber = (name: string, max: number): string => `\n#define ${name} floor(${name} * ${max}.0 + 0.5)`;

/** The vertex shader with `name` read back as a whole number; as it was if it does not declare `name`. */
export function readBack(vs: string, name: string, max: number): string {
  return vs.replace(new RegExp(`^\\s*in float ${name};`, 'm'), d => d + wholeNumber(name, max));
}

type Attributes = Record<string, { type?: string }>;
type Manager = { add(a: Attributes): void; addInstanced(a: Attributes): void };
type Patched = { initializeState(...a: unknown[]): void; getShaders(...a: unknown[]): { vs: string }; context: { device: { type: string } };
  getAttributeManager(): Manager | null };

/** deck.gl's name for each attribute, its type there, the type here, and the whole number that 1 stands for. */
const WHOLE: [layer: { prototype: object }, name: string, from: string, to: string, max: number][] = [
  [PathLayer, 'instanceTypes', 'uint8', 'unorm8', 255],
  [SolidPolygonLayer, 'instanceVertexValid', 'uint16', 'unorm16', 65535],
];

/** deck.gl seals each layer's attribute manager and does not export its class, so the class is reached from the first one
 *  made. Only these two attributes, in the types deck.gl gives them, are changed. */
const managed = new WeakSet<Manager>();
function retype(am: Manager): void {
  const P = Object.getPrototypeOf(am) as Manager;
  if (managed.has(P)) return;
  managed.add(P);
  for (const how of ['add', 'addInstanced'] as const) {   // the walls' is added the first way, the paths' the second
    const add = P[how];
    P[how] = function (this: Manager, attributes) {
      for (const [, name, from, to] of WHOLE) if (attributes[name]?.type === from) attributes[name].type = to;
      add.call(this, attributes);
    };
  }
}

let done = false;
/** Once, before the first layer is made. */
export function normalizeWholeNumbers(): void {
  if (done) return;
  done = true;
  for (const [layer, name, , , max] of WHOLE) {
    const P = layer.prototype as Patched, init = P.initializeState, shaders = P.getShaders;
    P.initializeState = function (this: Patched, ...a) {
      const am = this.getAttributeManager();
      if (am && this.context.device.type === 'webgl') retype(am);
      init.apply(this, a);
    };
    P.getShaders = function (this: Patched, ...a) {
      const s = shaders.apply(this, a);
      if (this.context.device.type === 'webgl') s.vs = readBack(s.vs, name, max);
      return s;
    };
  }
}
