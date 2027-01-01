"""The buried streams as a network, for drawing only (DESIGN.md 7, Buried streams).

A stream is drawn as a line that widens downstream. The source gives lines with no direction and no width, so both
are worked out here: the lines are joined into a network where an end meets another line, the network is walked
upstream from its mouths (where a line reaches today's water), and every point gets the length of stream above it.
The drawn width is a function of that length (config.STREAM_WIDTH_M): a drawing convention, not a measurement.

Corners are rounded within config.STREAM_ROUND_M so a line digitised in straight runs does not draw as a zigzag.
"""
from __future__ import annotations

import numpy as np
import shapely
from shapely import STRtree
from shapely.ops import substring


def node_lines(lines: list, tol: float) -> list[tuple[int, object]]:
    """Cut each line where another line's end meets its interior (within tol): [(source index, piece)]."""
    arr = np.array(lines, dtype=object)
    tree = STRtree(arr)
    ends = np.concatenate([shapely.get_point(arr, 0), shapely.get_point(arr, -1)])
    owner = np.concatenate([np.arange(len(arr)), np.arange(len(arr))])
    cuts: dict[int, list[float]] = {}
    pi, li = tree.query(ends, predicate="dwithin", distance=tol)
    for p, l in zip(pi, li):
        if owner[p] == l:
            continue
        d = arr[l].project(ends[p])
        if tol < d < arr[l].length - tol:
            cuts.setdefault(int(l), []).append(float(d))
    out = []
    for i, ln in enumerate(arr):
        ds = sorted(set(round(d, 2) for d in cuts.get(i, [])))
        stops = [0.0] + [d for k, d in enumerate(ds) if k == 0 or d - ds[k - 1] > tol] + [ln.length]
        for a, b in zip(stops[:-1], stops[1:]):
            piece = substring(ln, a, b) if len(stops) > 2 else ln
            if piece.geom_type == "LineString" and piece.length > 0:
                out.append((i, piece))
    return out


def upstream_lengths(edges: list, mouths, tol: float) -> list[tuple[object, float]]:
    """Each edge turned to run downstream, with the length of stream above its upper end: [(line, length above)].

    `mouths` is the water the streams run into (a geometry); a network that never reaches it is walked from its free
    end nearest to that water (a heuristic)."""
    n = len(edges)
    ends = np.array([shapely.get_point(e, k) for e in edges for k in (0, -1)], dtype=object)   # 2 per edge
    # ends within tol of each other are one node
    parent = np.arange(len(ends))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    tree = STRtree(ends)
    a, b = tree.query(ends, predicate="dwithin", distance=tol)
    for i, j in zip(a, b):
        ri, rj = find(int(i)), find(int(j))
        if ri != rj:
            parent[max(ri, rj)] = min(ri, rj)
    node = np.array([find(i) for i in range(len(ends))])
    ids = {v: k for k, v in enumerate(sorted(set(node.tolist())))}
    node = np.array([ids[v] for v in node.tolist()])
    nn = len(ids)
    pt = np.empty(nn, dtype=object)
    pt[node] = ends
    adj: list[list[tuple[int, int]]] = [[] for _ in range(nn)]      # node -> [(other node, edge)]
    for e in range(n):
        u, v = int(node[2 * e]), int(node[2 * e + 1])
        adj[u].append((v, e)); adj[v].append((u, e))
    dist = shapely.distance(pt, mouths)
    depth = np.full(nn, -1)
    queue = [i for i in range(nn) if dist[i] <= tol]
    for i in queue:
        depth[i] = 0
    comp = np.full(nn, -1)
    for start in range(nn):                                         # connected components
        if comp[start] >= 0:
            continue
        comp[start] = start
        stack = [start]
        while stack:
            u = stack.pop()
            for v, _ in adj[u]:
                if comp[v] < 0:
                    comp[v] = start; stack.append(v)
    rooted = set(comp[depth == 0].tolist())
    for c in set(comp.tolist()) - rooted:                           # no mouth: the free end nearest the water
        members = np.flatnonzero(comp == c)
        free = [i for i in members if len(adj[i]) == 1] or list(members)
        r = min(free, key=lambda i: dist[i])
        depth[r] = 0; queue.append(int(r))
    head = 0
    while head < len(queue):
        u = queue[head]; head += 1
        for v, _ in adj[u]:
            if depth[v] < 0:
                depth[v] = depth[u] + 1; queue.append(v)
    rank = depth * (nn + 1) + np.arange(nn)                         # ties broken by id, so no two nodes are level
    above = np.zeros(nn)
    lengths = np.array([e.length for e in edges])
    up = np.where(rank[node[0::2]] > rank[node[1::2]], node[0::2], node[1::2])
    down = np.where(rank[node[0::2]] > rank[node[1::2]], node[1::2], node[0::2])
    for e in sorted(range(n), key=lambda e: -rank[up[e]]):          # every edge into a node before any edge out of it
        if up[e] != down[e]:
            above[down[e]] += lengths[e] + above[up[e]]
    out = []
    for e in range(n):
        ln = edges[e] if node[2 * e] == up[e] else shapely.reverse(edges[e])
        out.append((ln, float(above[up[e]])))
    return out


def rounded(ln, cut_m: float, passes: int = 2):
    """`ln` with each corner cut off within cut_m of it (Chaikin's corner cutting, capped), ends kept."""
    c = shapely.get_coordinates(ln)
    for _ in range(passes):
        if len(c) < 3:
            break
        seg = c[1:] - c[:-1]
        length = np.hypot(seg[:, 0], seg[:, 1])
        f = np.minimum(0.25, cut_m / np.maximum(length, 1e-9))[:, None]
        q = c[:-1] + seg * f            # just after each vertex
        r = c[1:] - seg * f             # just before the next
        mid = np.empty((2 * len(seg), 2))
        mid[0::2], mid[1::2] = q, r
        c = np.vstack([c[:1], mid[1:-1], c[-1:]])
    return shapely.linestrings(c)


def width_m(above_m: np.ndarray, w_min: float, w_max: float, full_m: float) -> np.ndarray:
    """Drawn width for a length of stream above: w_min at a source, w_max from full_m of stream above, by square root."""
    return w_min + (w_max - w_min) * np.sqrt(np.clip(np.asarray(above_m, dtype=float) / full_m, 0, 1))
