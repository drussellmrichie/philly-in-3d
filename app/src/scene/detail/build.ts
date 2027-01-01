/**
 * The parts the landmarks' near models are made of (cityhall/, thirtieth/, and the rest): walls with openings cut in them, columns, pilasters, cornices,
 * pediments, dormers, and turned and lofted shapes, written into one indexed triangle mesh. Nothing is loaded.
 *
 * Coordinates are the building's own: x to its east, y to its north, z metres above the pavement. A face of the building
 * is a `Face`: `s` runs along it from left to right as seen from outside, `d` outward, and `s` x `z` = `d`.
 */

/** What the fragment shader draws on a surface (layer.ts). */
export const MAT = {
  plain: 0, ashlar: 1, rustic: 2, carved: 3, flute: 4, slate: 5, glass: 6, clock: 7, metal: 8, iron: 9, louver: 10, roof: 11, dark: 12, copper: 13,
  ice: 14, glow: 15, shade: 16, paving: 17,   // Dilworth Park in winter (dilworth/winter.ts)
  sash: 18, brick: 19, tile: 20, water: 21, pane: 22,
  curtain: 23, ribbon: 24, skin: 25,   // the glass towers' walls (towers/model.ts)
  punch: 28,   // a stone tower's wall with its windows (towers/market.ts)
  seat: 40, turf: 41, gridiron: 42,   // the stadiums' stands and fields (stadiums/seat_shader.ts)
  sheet: 29,   // a white sheet roof in one even tone: no branch of any shader takes it (convention_center/model.ts)
  clear: 26, well: 27,   // Dilworth Park's glass entrances (dilworth/headhouses.ts)
} as const;
export type Mat = (typeof MAT)[keyof typeof MAT];
export type RGB = readonly [number, number, number];
export type P3 = [number, number, number];
export type P2 = [number, number];

export interface Face { ox: number; oy: number; sx: number; sy: number; dx: number; dy: number }
/** A face whose left-to-right direction is `deg` from the building's east; its `s` and `d` are measured from (ox, oy). */
export function face(deg: number, ox = 0, oy = 0): Face {
  const a = deg * Math.PI / 180, c = Math.round(Math.cos(a) * 1e12) / 1e12, s = Math.round(Math.sin(a) * 1e12) / 1e12;
  return { ox, oy, sx: c, sy: s, dx: s, dy: -c };
}
export const at = (f: Face, s: number, d: number, z: number): P3 => [f.ox + f.sx * s + f.dx * d, f.oy + f.sy * s + f.dy * d, z];

export interface Mesh {
  positions: Float32Array; normals: Int8Array; colors: Uint8Array; aux: Float32Array; indices: Uint32Array;
  vertices: number; triangles: number;
}

/** An opening in a wall: centre `c`, width `w`, from `z0` to its springing `z1`, with an arch rising `rise` above that. */
export interface Opening {
  c: number; w: number; z0: number; z1: number; rise?: number; depth?: number;
  /** What closes it: glass, louvres, dark, or nothing (a passage). */
  fill?: 'glass' | 'dark' | 'louver' | 'open';
  /** The dressing round it. */
  trim?: 'none' | 'frame' | 'hood' | 'gable' | 'bow' | 'arch';
}

const N_ARC = 10;
/** An arch's points from left to right over an opening, (s, z). */
export function arcPoints(o: Opening, n = N_ARC, grow = 0): P2[] {
  const rise = o.rise ?? 0, h = o.w / 2 + grow;
  if (rise <= 0) return [[o.c - h, o.z1 + grow], [o.c + h, o.z1 + grow]];
  const r0 = (o.w * o.w / 4 + rise * rise) / (2 * rise), r = r0 + grow, cz = o.z1 + rise - r0;
  const a = Math.asin(Math.min(1, (o.w / 2) / r0));
  return Array.from({ length: n + 1 }, (_, i) => { const t = -a + 2 * a * i / n; return [o.c + r * Math.sin(t), cz + r * Math.cos(t)] as P2; });
}

export class Builder {
  private pos: number[] = []; private nrm: number[] = []; private col: number[] = []; private aux: number[] = []; private idx: number[] = [];
  color: RGB = [255, 255, 255];
  mat: Mat = MAT.plain;
  /** Share of the sky's light a surface gets: less in a reveal or behind columns. */
  ao = 1;
  /** The ledge above the surface being drawn, for the shade under it: its height, and how far it stands out. */
  ledge: [number, number] = [0, 0];
  /** Metres added to every height, for a building of a group that stands lower than the rest. */
  foot = 0;

  /** Runs `f` with the colour, material, or shade changed, then puts them back. */
  with(set: Partial<Pick<Builder, 'color' | 'mat' | 'ao' | 'ledge'>>, f: () => void): void {
    const { color, mat, ao, ledge } = this;
    Object.assign(this, set); f(); Object.assign(this, { color, mat, ao, ledge });
  }
  vert(p: P3, n: P3, aux?: P2): number {
    const i = this.pos.length / 3;
    this.pos.push(p[0], p[1], p[2] + this.foot);
    this.nrm.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127), this.mat);
    this.col.push(this.color[0], this.color[1], this.color[2], Math.round(Math.max(0, Math.min(1, this.ao)) * 255));
    if (aux) this.aux.push(aux[0], aux[1]);
    else if (this.ledge[1] > 0) this.aux.push(this.ledge[0] - p[2], this.ledge[1]);
    else this.aux.push(99, 0);
    return i;
  }
  /** A triangle of points already written. */
  tri(i: number, j: number, k: number): void { this.idx.push(i, j, k); }
  /** A flat polygon, counter-clockwise from its front (convex). */
  poly(ps: P3[], aux?: P2[]): void {
    // Newell's normal: holds for a quad whose first corner is degenerate
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i], b = ps[(i + 1) % ps.length];
      x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const l = Math.hypot(x, y, z);
    if (l < 1e-7) return;
    const n: P3 = [x / l, y / l, z / l], i0 = this.pos.length / 3;
    ps.forEach((p, i) => this.vert(p, n, aux?.[i]));
    for (let i = 2; i < ps.length; i++) this.idx.push(i0, i0 + i - 1, i0 + i);
  }
  /** A rectangle of a face at distance `d`. */
  rect(f: Face, s0: number, s1: number, d: number, z0: number, z1: number): void {
    if (s1 - s0 < 1e-4 || z1 - z0 < 1e-4) return;
    this.poly([at(f, s0, d, z0), at(f, s1, d, z0), at(f, s1, d, z1), at(f, s0, d, z1)]);
  }
  /** A box standing on a face, whose top may be smaller than its foot (`ti` in from each side and front). */
  box(f: Face, s0: number, s1: number, d0: number, d1: number, z0: number, z1: number, o: { ti?: number; bottom?: boolean; back?: boolean; top?: boolean } = {}): void {
    const t = o.ti ?? 0, b = o.back ? t : 0;
    const q = [at(f, s0, d1, z0), at(f, s1, d1, z0), at(f, s1, d0, z0), at(f, s0, d0, z0)];
    const u = [at(f, s0 + t, d1 - t, z1), at(f, s1 - t, d1 - t, z1), at(f, s1 - t, d0 + b, z1), at(f, s0 + t, d0 + b, z1)];
    this.poly([q[0], q[1], u[1], u[0]]);
    this.poly([q[1], q[2], u[2], u[1]]);
    this.poly([q[3], q[0], u[0], u[3]]);
    if (o.back) this.poly([q[2], q[3], u[3], u[2]]);
    if (o.top !== false) this.poly([u[0], u[1], u[2], u[3]]);
    if (o.bottom) this.poly([q[3], q[2], q[1], q[0]]);
  }
  /** A convex outline (s, z), counter-clockwise from outside, standing out from `d0` to `d1`. */
  extrude(f: Face, ps: P2[], d0: number, d1: number): void {
    this.poly(ps.map(p => at(f, p[0], d1, p[1])));
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i], b = ps[(i + 1) % ps.length];
      this.poly([at(f, a[0], d0, a[1]), at(f, b[0], d0, b[1]), at(f, b[0], d1, b[1]), at(f, a[0], d1, a[1])]);
    }
  }
  /** A band between two lines of points (s, z), inner then outer, left to right, standing out from `d0` to `d1`. */
  band(f: Face, inner: P2[], outer: P2[], d0: number, d1: number): void {
    for (let i = 0; i + 1 < inner.length; i++) {
      const a = inner[i], b = inner[i + 1], c = outer[i + 1], e = outer[i];
      this.poly([at(f, a[0], d1, a[1]), at(f, b[0], d1, b[1]), at(f, c[0], d1, c[1]), at(f, e[0], d1, e[1])]);
      this.poly([at(f, e[0], d1, e[1]), at(f, c[0], d1, c[1]), at(f, c[0], d0, c[1]), at(f, e[0], d0, e[1])]);
      this.poly([at(f, a[0], d0, a[1]), at(f, b[0], d0, b[1]), at(f, b[0], d1, b[1]), at(f, a[0], d1, a[1])]);
    }
    for (const [i, flip] of [[0, false], [inner.length - 1, true]] as const) {
      const a = inner[i], e = outer[i], q = [at(f, a[0], d1, a[1]), at(f, e[0], d1, e[1]), at(f, e[0], d0, e[1]), at(f, a[0], d0, a[1])];
      this.poly(flip ? q.reverse() : q);
    }
  }
  /**
   * A profile (out, z) drawn along a path on the ground whose outside is on its right (counter-clockwise for a closed
   * outline), with its corners mitred. An open path ends flush, buried in what stands behind.
   */
  sweep(path: P2[], closed: boolean, prof: P2[]): void {
    const n = path.length, dir: P2[] = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = path[i], b = path[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      dir.push([(b[0] - a[0]) / l, (b[1] - a[1]) / l]);
    }
    const mitre = path.map((_, i): P2 => {
      const a = closed ? dir[(i + n - 1) % n] : dir[Math.max(0, i - 1)], b = closed ? dir[i] : dir[Math.min(dir.length - 1, i)];
      const m: P2 = [a[1] + b[1], -a[0] - b[0]], k = (m[0] * b[1] - m[1] * b[0]) || 1;
      return [m[0] / k, m[1] / k];
    });
    for (let i = 0; i < dir.length; i++) {
      const j = (i + 1) % n, p = path[i], q = path[j], mp = mitre[i], mq = mitre[j];
      for (let k = 0; k + 1 < prof.length; k++) {
        const [o0, z0] = prof[k], [o1, z1] = prof[k + 1];
        this.poly([[p[0] + mp[0] * o0, p[1] + mp[1] * o0, z0], [q[0] + mq[0] * o0, q[1] + mq[1] * o0, z0],
          [q[0] + mq[0] * o1, q[1] + mq[1] * o1, z1], [p[0] + mp[0] * o1, p[1] + mp[1] * o1, z1]]);
      }
    }
  }
  /** A flat-sided stack round an axis: `sides` faces, from (distance from the axis to a face, z) up. */
  stack(cx: number, cy: number, sides: number, prof: P2[], turn = 0): void {
    const k = 1 / Math.cos(Math.PI / sides), pt = (i: number, r: number, z: number): P3 => {
      const a = turn + (i - 0.5) * 2 * Math.PI / sides; return [cx + r * k * Math.cos(a), cy + r * k * Math.sin(a), z];
    };
    for (let j = 0; j + 1 < prof.length; j++) for (let i = 0; i < sides; i++) {
      const [r0, z0] = prof[j], [r1, z1] = prof[j + 1];
      this.poly([pt(i, r0, z0), pt(i + 1, r0, z0), pt(i + 1, r1, z1), pt(i, r1, z1)]);
    }
  }
  /** A turned shape: (radius, z) round an upright axis, smooth round it, and along it too with `soft` (a figure). */
  lathe(cx: number, cy: number, prof: P2[], n = 12, flat: [number, number] = [1, 1], turn = 0, soft = false): void {
    const ct = Math.cos(turn), st = Math.sin(turn);
    const seg = prof.slice(1).map(([r, z], j): P2 => { const [a, b] = prof[j], l = Math.hypot(r - a, z - b) || 1; return [(z - b) / l, (a - r) / l]; });
    const mix = (j: number, k: number): P2 => { const a = seg[j], b = seg[k]; if (!soft || !b) return a; const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
    for (let j = 0; j + 1 < prof.length; j++) {
      const [r0, z0] = prof[j], [r1, z1] = prof[j + 1], l = Math.hypot(r1 - r0, z1 - z0);
      if (l < 1e-6) continue;
      const lo = mix(j, j - 1), hi = mix(j, j + 1), i0 = this.pos.length / 3;
      for (let i = 0; i <= n; i++) {
        const a = i / n * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
        const put = (r: number, z: number): P3 => { const x = r * c * flat[0], y = r * s * flat[1]; return [cx + x * ct - y * st, cy + x * st + y * ct, z]; };
        const turned = ([nr, nz]: P2): P3 => { const nx = nr * c / flat[0], ny = nr * s / flat[1]; return norm([nx * ct - ny * st, nx * st + ny * ct, nz]); };
        // a fluted shaft takes its angle for the flutes, and has no ledge
        const t: P2 | undefined = this.mat === MAT.flute ? [a, 0] : undefined;
        this.vert(put(r0, z0), turned(lo), t); this.vert(put(r1, z1), turned(hi), t);
      }
      for (let i = 0; i < n; i++) {
        const a = i0 + i * 2;
        if (r0 > 1e-6) this.idx.push(a, a + 2, a + 1);
        if (r1 > 1e-6) this.idx.push(a + 1, a + 2, a + 3);
      }
    }
  }
  /** A round limb through points, each with its radius (a statue's arm, a wing's edge). */
  limb(line: [number, number, number, number][], n = 8): void {
    const end = (a: [number, number, number, number], b: [number, number, number, number]): [number, number, number, number][] => {
      const t = norm([a[0] - b[0], a[1] - b[1], a[2] - b[2]]);
      return [[0.98, 0.02], [0.62, 0.78]].map(([k, q]) => [a[0] + t[0] * a[3] * k, a[1] + t[1] * a[3] * k, a[2] + t[2] * a[3] * k, a[3] * q]);
    };
    const ps = [...end(line[0], line[1]), ...line, ...end(line[line.length - 1], line[line.length - 2]).reverse()];
    const ring = ps.map((p, i) => {
      const a = ps[Math.max(0, i - 1)], b = ps[Math.min(ps.length - 1, i + 1)];
      const t = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), u = norm(cross(t, Math.abs(t[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), v = cross(t, u);
      return Array.from({ length: n + 1 }, (_, k) => {
        const q = k / n * 2 * Math.PI, c = Math.cos(q), s = Math.sin(q), m: P3 = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
        return this.vert([p[0] + m[0] * p[3], p[1] + m[1] * p[3], p[2] + m[2] * p[3]], m);
      });
    });
    for (let i = 0; i + 1 < ring.length; i++) for (let k = 0; k < n; k++) {
      this.idx.push(ring[i][k], ring[i][k + 1], ring[i + 1][k], ring[i + 1][k], ring[i][k + 1], ring[i + 1][k + 1]);
    }
  }
  /** A squared beam from one point to another, `w` wide and `h` thick, lying with its back toward `down`. */
  beam(a: P3, b: P3, w: number, h: number, out: P3): void {
    const t = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), u = norm(cross(t, out)), v = cross(u, t);
    const c = (p: P3, i: number, j: number): P3 => [p[0] + u[0] * w / 2 * i + v[0] * h * j, p[1] + u[1] * w / 2 * i + v[1] * h * j, p[2] + u[2] * w / 2 * i + v[2] * h * j];
    this.poly([c(a, -1, 1), c(a, 1, 1), c(b, 1, 1), c(b, -1, 1)]);
    this.poly([c(a, 1, 1), c(a, 1, 0), c(b, 1, 0), c(b, 1, 1)]);
    this.poly([c(a, -1, 0), c(a, -1, 1), c(b, -1, 1), c(b, -1, 0)]);
    this.poly([c(b, -1, 0), c(b, -1, 1), c(b, 1, 1), c(b, 1, 0)]);
  }

  // ---- the parts of a wall ----

  /** A wall from s0 to s1 with openings cut in it, their reveals, what fills them, and their dressings. */
  wall(f: Face, d: number, s0: number, s1: number, z0: number, z1: number, ops: Opening[] = []): void {
    let s = s0;
    for (const o of [...ops].sort((a, b) => a.c - b.c)) {
      const l = o.c - o.w / 2, r = o.c + o.w / 2;
      this.rect(f, s, l, d, z0, z1);
      this.rect(f, l, r, d, z0, o.z0);
      const top = arcPoints(o);
      for (let i = 0; i + 1 < top.length; i++) {
        const a = top[i], b = top[i + 1];
        this.poly([at(f, a[0], d, a[1]), at(f, b[0], d, b[1]), at(f, b[0], d, z1), at(f, a[0], d, z1)]);
      }
      this.opening(f, d, o, top);
      s = r;
    }
    this.rect(f, s, s1, d, z0, z1);
  }
  private opening(f: Face, d: number, o: Opening, top: P2[]): void {
    const l = o.c - o.w / 2, r = o.c + o.w / 2, e = d - (o.depth ?? 0.45);
    this.with({ ao: this.ao * 0.72, mat: MAT.plain, ledge: [0, 0] }, () => {
      this.poly([at(f, l, d, o.z0), at(f, l, d, o.z1), at(f, l, e, o.z1), at(f, l, e, o.z0)].reverse());
      this.poly([at(f, r, d, o.z0), at(f, r, e, o.z0), at(f, r, e, o.z1), at(f, r, d, o.z1)].reverse());
      if (o.fill !== 'open') this.poly([at(f, l, d, o.z0), at(f, r, d, o.z0), at(f, r, e, o.z0), at(f, l, e, o.z0)]);
      for (let i = 0; i + 1 < top.length; i++) {
        const a = top[i], b = top[i + 1];
        this.poly([at(f, a[0], e, a[1]), at(f, b[0], e, b[1]), at(f, b[0], d, b[1]), at(f, a[0], d, a[1])]);
      }
    });
    if (o.fill !== 'open') {
      const mat = o.fill === 'louver' ? MAT.louver : o.fill === 'dark' ? MAT.dark : MAT.glass;
      this.with({ mat, ledge: [0, 0], ...(mat === MAT.dark ? { color: [38, 36, 36] as RGB } : mat === MAT.glass ? { color: [Math.min(255, o.w * 40), Math.min(255, (o.z1 - o.z0) * 16), o.rise ? 255 : 0] as RGB } : {}) }, () => {
        const uv = (s: number, z: number): P2 => [s - o.c, z - o.z0];
        this.poly([at(f, l, e, o.z0), at(f, r, e, o.z0), at(f, r, e, o.z1), at(f, l, e, o.z1)], [uv(l, o.z0), uv(r, o.z0), uv(r, o.z1), uv(l, o.z1)]);
        if (o.rise) for (let i = 0; i + 1 < top.length; i++) {
          const a = top[i], b = top[i + 1];
          this.poly([at(f, a[0], e, o.z1), at(f, b[0], e, o.z1), at(f, b[0], e, b[1]), at(f, a[0], e, a[1])], [uv(a[0], o.z1), uv(b[0], o.z1), uv(b[0], b[1]), uv(a[0], a[1])]);
        }
      });
    }
    const t = o.trim ?? 'none';
    if (t === 'none') return;
    const w = Math.min(0.34, o.w * 0.17), p = 0.14;
    this.with({ mat: MAT.plain, ledge: [0, 0] }, () => {
      const inner: P2[] = [[l, o.z0], ...top, [r, o.z0]];
      const outer: P2[] = [[l - w, o.z0], ...arcPoints(o, N_ARC, w), [r + w, o.z0]];
      if (!o.rise) { outer[1] = [l - w, o.z1 + w]; outer[2] = [r + w, o.z1 + w]; }
      this.band(f, inner, outer, d, d + p);
      this.box(f, l - w - 0.12, r + w + 0.12, d, d + 0.34, o.z0 - 0.26, o.z0, { bottom: true });            // the sill
      const zt = o.z1 + (o.rise ?? 0) + w;
      if (o.rise) this.extrude(f, [[o.c - 0.16, zt - w - 0.12], [o.c + 0.16, zt - w - 0.12], [o.c + 0.26, zt + 0.16], [o.c - 0.26, zt + 0.16]], d, d + 0.34);   // the keystone
      if (t === 'hood' || t === 'gable' || t === 'bow') {
        const a = l - w - 0.2, b = r + w + 0.2, zb = zt + 0.16;
        for (const s of [l - w / 2, r + w / 2]) this.box(f, s - 0.13, s + 0.13, d, d + 0.3, zb - 0.55, zb, { bottom: true });   // its brackets
        this.box(f, a + 0.1, b - 0.1, d, d + 0.34, zb, zb + 0.16, { bottom: true });
        this.box(f, a, b, d, d + 0.5, zb + 0.16, zb + 0.34, { bottom: true });
        if (t === 'gable') this.gable(f, d, o.c, zb + 0.34, b - a, (b - a) * 0.24, 0.46);
        if (t === 'bow') this.bow(f, d, o.c, zb + 0.34, b - a, (b - a) * 0.2, 0.46);
      }
    });
  }
  /** A triangular pediment on a cornice: its field, set back, and its raking cornice. */
  gable(f: Face, d: number, c: number, z: number, w: number, h: number, out: number, th = Math.max(0.2, h * 0.16)): void {
    const a: P2 = [c - w / 2, z], b: P2 = [c + w / 2, z], t: P2 = [c, z + h], k = th * Math.hypot(w / 2, h) / (w / 2), i = th * 2.6;
    this.with({ mat: MAT.carved, ao: this.ao * 0.85 }, () => this.extrude(f, [a, b, t], d, d + out * 0.4));
    this.band(f, [[a[0] + i, z], [c, z + h - k], [b[0] - i, z]], [a, t, b], d, d + out);
  }
  /** A segmental pediment: the same with a bowed top. */
  bow(f: Face, d: number, c: number, z: number, w: number, h: number, out: number, th = Math.max(0.2, h * 0.2)): void {
    const o: Opening = { c, w, z0: z, z1: z, rise: h }, top = arcPoints(o, 14);
    const inner = arcPoints({ ...o, w: w - th * 2.4, rise: h - th }, 14);
    this.with({ mat: MAT.carved, ao: this.ao * 0.85 }, () => {
      for (let i = 0; i + 1 < top.length; i++) this.poly([at(f, top[i][0], d + out * 0.4, z), at(f, top[i + 1][0], d + out * 0.4, z), at(f, top[i + 1][0], d + out * 0.4, top[i + 1][1]), at(f, top[i][0], d + out * 0.4, top[i][1])]);
    });
    this.band(f, inner, top, d, d + out);
  }
  /** A column with its base, tapered shaft, and leafed capital. `d` is its axis. */
  column(f: Face, s: number, d: number, z0: number, z1: number, r: number, n = 12, leaf: RGB = this.color): void {
    const [x, y] = at(f, s, d, 0), h = z1 - z0, cap = r * 2.3;
    const b = (e: number, za: number, zb: number) => this.box(f, s - e, s + e, d - e, d + e, za, zb, { back: true, bottom: true });
    b(r * 1.38, z0, z0 + r * 0.45);
    this.with({ mat: MAT.plain, ledge: [0, 0] }, () => this.lathe(x, y, [[r * 1.34, z0 + r * 0.45], [r * 1.34, z0 + r * 0.75], [r * 1.12, z0 + r * 0.95], [r, z0 + r * 1.1]], n));
    this.with({ mat: MAT.flute }, () => this.lathe(x, y, [[r, z0 + r * 1.1], [r * 0.97, z0 + h * 0.4], [r * 0.84, z1 - cap]], n));
    this.with({ mat: MAT.carved, color: leaf }, () => this.lathe(x, y, [[r * 0.98, z1 - cap], [r * 0.92, z1 - cap * 0.92], [r * 1.12, z1 - cap * 0.6], [r * 0.98, z1 - cap * 0.55], [r * 1.42, z1 - r * 0.3]], n));
    b(r * 1.35, z1 - r * 0.3, z1);
  }
  /** A flat pilaster with a base and a leafed capital. */
  pilaster(f: Face, s: number, d: number, z0: number, z1: number, w: number, p = 0.28): void {
    const h = w / 2, c = w * 0.95;
    this.box(f, s - h * 1.25, s + h * 1.25, d, d + p * 1.45, z0, z0 + w * 0.45);
    this.with({ mat: MAT.plain }, () => {
      this.box(f, s - h, s + h, d, d + p, z0 + w * 0.45, z1 - c, { top: false });
      this.with({ ao: this.ao * 0.86 }, () => this.box(f, s - h * 0.55, s + h * 0.55, d + p, d + p + 0.05, z0 + w, z1 - c - w * 0.5));
    });
    this.with({ mat: MAT.carved }, () => {
      const q = (e: number, o: number, z: number) => [at(f, s - e, d + o, z), at(f, s + e, d + o, z), at(f, s + e, d, z), at(f, s - e, d, z)];
      const a = q(h, p, z1 - c), b = q(h * 1.4, p * 1.8, z1 - w * 0.12);
      this.poly([a[0], a[1], b[1], b[0]]); this.poly([a[1], a[2], b[2], b[1]]); this.poly([a[3], a[0], b[0], b[3]]);
    });
    this.box(f, s - h * 1.4, s + h * 1.4, d, d + p * 1.85, z1 - w * 0.12, z1, { bottom: true });
  }
  /** The ground path of a piece that stands out from a wall at `d` to `d + out`. */
  jut(f: Face, s0: number, s1: number, d: number, out: number, back = 0.6): P2[] {
    return ([[s0, d - back], [s0, d + out], [s1, d + out], [s1, d - back]] as P2[]).map(p => at(f, p[0], p[1], 0).slice(0, 2) as P2);
  }
  /** Small blocks under a cornice along a run of a face. */
  blocks(f: Face, s0: number, s1: number, d: number, out: number, z0: number, z1: number, pitch = 0.95, share = 0.42): void {
    const n = Math.max(1, Math.round((s1 - s0) / pitch)), p = (s1 - s0) / n;
    this.with({ ao: this.ao * 0.9 }, () => { for (let i = 0; i < n; i++) { const c = s0 + (i + 0.5) * p; this.box(f, c - p * share / 2, c + p * share / 2, d, d + out, z0, z1, { bottom: true, top: false }); } });
  }
  /** A balustrade along a run of a face. */
  balustrade(f: Face, s0: number, s1: number, d: number, z0: number, h = 1.0, pitch = 0.42): void {
    this.box(f, s0, s1, d - 0.16, d + 0.16, z0, z0 + h * 0.16, { back: true });
    this.box(f, s0, s1, d - 0.18, d + 0.18, z0 + h * 0.82, z0 + h, { back: true, bottom: true });
    const n = Math.max(1, Math.round((s1 - s0) / pitch)), p = (s1 - s0) / n;
    for (let i = 0; i < n; i++) { const c = s0 + (i + 0.5) * p; this.box(f, c - 0.09, c + 0.09, d - 0.09, d + 0.09, z0 + h * 0.16, z0 + h * 0.82, { back: true, top: false }); }
  }
  /** A robed standing figure in outline (the caryatids, the tower's bronzes), `h` tall, facing out of the face. */
  figure(f: Face, s: number, d: number, z: number, h: number, wide = 1): void {
    const [x, y] = at(f, s, d, 0), t = Math.atan2(f.sy, f.sx), k = h * wide;
    this.lathe(x, y, [[k * 0.15, z], [k * 0.16, z + h * 0.1], [k * 0.115, z + h * 0.5], [k * 0.1, z + h * 0.6], [k * 0.145, z + h * 0.76], [k * 0.12, z + h * 0.83], [k * 0.04, z + h * 0.86]], 9, [1, 0.8], t, true);
    this.lathe(x, y, [[0.001, z + h * 0.85], [h * 0.06, z + h * 0.88], [h * 0.068, z + h * 0.94], [h * 0.045, z + h * 0.99], [0.001, z + h]], 8, [1, 1], 0, true);
    for (const e of [-1, 1]) this.limb([[...at(f, s + e * k * 0.13, d, z + h * 0.79), h * 0.045], [...at(f, s + e * k * 0.2, d + h * 0.03, z + h * 0.6), h * 0.04], [...at(f, s + e * k * 0.12, d + h * 0.13, z + h * 0.5), h * 0.03]], 6);
  }
  /** A round window: a disc of glass in a raised ring. */
  roundel(f: Face, d: number, c: number, z: number, r: number, ring: number): void {
    const n = 16, pt = (q: number, i: number): P2 => [c - q * Math.cos(2 * Math.PI * i / n), z + q * Math.sin(2 * Math.PI * i / n)];
    const line = (q: number) => Array.from({ length: n + 1 }, (_, i) => pt(q, i));
    this.with({ mat: MAT.glass, ledge: [0, 0], ao: this.ao * 0.8, color: [r * 80, r * 32, 255] }, () => { const q = line(r).slice(0, n).reverse(); this.poly(q.map(p => at(f, p[0], d + 0.02, p[1])), q.map(p => [p[0] - c, p[1] - z + r])); });
    this.with({ mat: MAT.plain }, () => this.band(f, line(r), line(r + ring), d, d + 0.26));
  }
  mesh(): Mesh {
    return {
      positions: new Float32Array(this.pos), normals: new Int8Array(this.nrm), colors: new Uint8Array(this.col), aux: new Float32Array(this.aux),
      indices: new Uint32Array(this.idx), vertices: this.pos.length / 3, triangles: this.idx.length / 3,
    };
  }
}

export const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function norm(a: P3): P3 { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
