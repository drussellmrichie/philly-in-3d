/**
 * Traffic drawn as instances of one small mesh (DESIGN.md 10.5, 14): every ship hull, mast, sail, funnel, train car,
 * and vehicle is a box, or a hull with a pointed bow, placed by its centre, length, width, height, bow length, and
 * heading. The per-object values live in typed arrays of fixed capacity that are refilled each frame and uploaded
 * in place, so a moving year rebuilds no polygons and allocates no GPU buffers. It draws exactly what the extruded
 * polygons of the earlier traffic layers drew (same corners, same lighting model).
 *
 * The layer takes binary data: `{ length, attributes: { getPosition, getBox, getHeading, getFillColor } }`. deck.gl
 * uploads an attribute only when its array object changes, so `TrafficBuffers` alternates between two sets of arrays.
 */
import { Layer, gouraudMaterial, project32, type DefaultProps, type LayerProps, type UpdateParameters } from '@deck.gl/core';
import { Geometry, Model } from '@luma.gl/engine';

const vs = /* glsl */ `\
#version 300 es
#define SHADER_NAME traffic-box-layer-vertex
in vec3 corners;          // x: 0 stern, 1 shoulder, 2 bow tip; y: -1, 0, 1 across; z: 0 foot, 1 top
in float faces;           // 0 top, 2 stern, 3 the -y side, 4 the +y side, 5 bow on -y, 6 bow on +y
in vec3 instancePositions;   // centre at the foot, scene metres from the origin
in vec4 instanceBoxes;       // length, width, height, bow length (m)
in float instanceHeadings;   // radians from +x
in vec4 instanceColors;
out vec4 vColor;
void main(void) {
  float L = instanceBoxes.x, W = instanceBoxes.y, H = instanceBoxes.z, bow = instanceBoxes.w;
  float lx = corners.x < 0.5 ? -0.5 * L : (corners.x < 1.5 ? 0.5 * L - bow : 0.5 * L);
  vec3 local = vec3(lx, corners.y * 0.5 * W, corners.z * H);
  float b = max(bow, 1e-3);
  vec3 n = faces < 0.5 ? vec3(0.0, 0.0, 1.0)
    : faces < 2.5 ? vec3(-1.0, 0.0, 0.0)
    : faces < 3.5 ? vec3(0.0, -1.0, 0.0)
    : faces < 4.5 ? vec3(0.0, 1.0, 0.0)
    : faces < 5.5 ? normalize(vec3(0.5 * W, -b, 0.0))
    : normalize(vec3(0.5 * W, b, 0.0));
  float c = cos(instanceHeadings), s = sin(instanceHeadings);
  vec3 pos = instancePositions + vec3(local.x * c - local.y * s, local.x * s + local.y * c, local.z);
  vec3 normal = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
  geometry.worldPosition = pos;
  gl_Position = project_position_to_clipspace(pos, vec3(0.0), vec3(0.0), geometry.position);
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  geometry.normal = project_normal(normal);
  vec3 lightColor = lighting_getLightColor(instanceColors.rgb, project.cameraPosition, geometry.position.xyz, geometry.normal);
  vColor = vec4(lightColor, instanceColors.a * layer.opacity);
  DECKGL_FILTER_COLOR(vColor, geometry);
}
`;

const fs = /* glsl */ `\
#version 300 es
#define SHADER_NAME traffic-box-layer-fragment
precision highp float;
in vec4 vColor;
out vec4 fragColor;
void main(void) {
  fragColor = vColor;
  geometry.uv = vec2(0.0);
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

/** The mesh: a pentagon prism (stern corners, shoulders, bow tip), top and five sides; a box when the bow is 0. */
function boxGeometry(): Geometry {
  // ring order around the outline: stern -y, shoulder -y, tip, shoulder +y, stern +y
  const ring: [number, number][] = [[0, -1], [1, -1], [2, 0], [1, 1], [0, 1]];
  const sideFace = [3, 5, 6, 4, 2];   // the face from ring[i] to ring[i + 1]
  const corners: number[] = [], faces: number[] = [];
  const v = (r: [number, number], z: number, f: number) => { corners.push(r[0], r[1], z); faces.push(f); };
  for (const [a, b] of [[1, 2], [2, 3], [3, 4]]) { v(ring[0], 1, 0); v(ring[a], 1, 0); v(ring[b], 1, 0); }
  for (let i = 0; i < 5; i++) {
    const a = ring[i], b = ring[(i + 1) % 5], f = sideFace[i];
    v(a, 0, f); v(b, 0, f); v(b, 1, f);
    v(a, 0, f); v(b, 1, f); v(a, 1, f);
  }
  return new Geometry({
    topology: 'triangle-list',
    attributes: { corners: { size: 3, value: new Float32Array(corners) }, faces: { size: 1, value: new Float32Array(faces) } },
  });
}

export type TrafficBoxLayerProps = LayerProps & { material?: unknown };

const defaultProps: DefaultProps<TrafficBoxLayerProps> = {
  material: true,   // deck.gl's lighting effect passes it to gouraudMaterial
};

export class TrafficBoxLayer extends Layer<TrafficBoxLayerProps> {
  static layerName = 'TrafficBoxLayer';
  static defaultProps = defaultProps;
  declare state: { model?: Model };

  getShaders() {
    return super.getShaders({ vs, fs, modules: [project32, gouraudMaterial] });
  }

  initializeState(): void {
    this.getAttributeManager()!.addInstanced({
      instancePositions: { size: 3, type: 'float32', accessor: 'getPosition' },
      instanceBoxes: { size: 4, type: 'float32', accessor: 'getBox' },
      instanceHeadings: { size: 1, type: 'float32', accessor: 'getHeading' },
      instanceColors: { size: 4, type: 'unorm8', accessor: 'getFillColor', defaultValue: [0, 0, 0, 255] },
    });
  }

  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    if (params.changeFlags.extensionsChanged || !this.state.model) {
      this.state.model?.destroy();
      this.state.model = new Model(this.context.device, {
        ...this.getShaders(),
        id: this.props.id,
        bufferLayout: this.getAttributeManager()!.getBufferLayouts(),
        geometry: boxGeometry(),
        isInstanced: true,
      });
      this.getAttributeManager()!.invalidateAll();
    }
  }

  draw(): void {
    const { model } = this.state;
    if (!model) return;
    model.setInstanceCount(this.getNumInstances());
    model.draw(this.context.renderPass);
  }
}

/** One set of per-object arrays at a capacity. */
interface BoxArrays { centre: Float32Array; box: Float32Array; heading: Float32Array; color: Uint8Array; capacity: number }
const arrays = (n: number): BoxArrays => ({ centre: new Float32Array(n * 3), box: new Float32Array(n * 4), heading: new Float32Array(n), color: new Uint8Array(n * 4), capacity: n });

/** A box as `TrafficBoxLayer` draws it. */
export interface Box { x: number; y: number; z0: number; len: number; wid: number; h: number; bow: number; heading: number; color: readonly [number, number, number] }

export interface BoxData { length: number; attributes: Record<string, { value: Float32Array | Uint8Array; size: number; normalized?: boolean }> }

/** Two sets of arrays per class, used in turn (deck.gl uploads an attribute only when its array object changes). */
export class TrafficBuffers {
  private sets: [BoxArrays, BoxArrays];
  private turn = 0;
  private last: { boxes: readonly Box[]; data: BoxData } | null = null;
  constructor(capacity = 2048) { this.sets = [arrays(capacity), arrays(capacity)]; }

  /** Fill the next set with these boxes and return the layer's binary data. Grows (both sets) only when a frame needs more room.
   *  The same boxes as the last time (the same objects, in the same order) give the same data, and nothing is uploaded. */
  fill(boxes: readonly Box[]): BoxData {
    const last = this.last;
    if (last && last.boxes.length === boxes.length && boxes.every((b, i) => b === last.boxes[i])) return last.data;
    this.turn ^= 1;
    if (boxes.length > this.sets[this.turn].capacity) {
      const n = Math.max(boxes.length, this.sets[0].capacity * 2);
      this.sets = [arrays(n), arrays(n)];
    }
    const a = this.sets[this.turn];
    boxes.forEach((b, i) => {
      a.centre[i * 3] = b.x; a.centre[i * 3 + 1] = b.y; a.centre[i * 3 + 2] = b.z0;
      a.box[i * 4] = b.len; a.box[i * 4 + 1] = b.wid; a.box[i * 4 + 2] = b.h; a.box[i * 4 + 3] = b.bow;
      a.heading[i] = b.heading;
      a.color[i * 4] = b.color[0]; a.color[i * 4 + 1] = b.color[1]; a.color[i * 4 + 2] = b.color[2]; a.color[i * 4 + 3] = 255;
    });
    const data: BoxData = {
      length: boxes.length,
      attributes: {
        getPosition: { value: a.centre, size: 3 }, getBox: { value: a.box, size: 4 }, getHeading: { value: a.heading, size: 1 },
        getFillColor: { value: a.color, size: 4, normalized: true },
      },
    };
    this.last = { boxes, data };
    return data;
  }
}
