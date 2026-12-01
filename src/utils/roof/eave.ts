import type { Point } from '../../types'
import { distance, distanceToSegment, pointInPolygon } from '../geometry'
import type { Edge } from './types'

export function projectT(point: Point, a: Point, b: Point): number {
  return Math.min(1, Math.max(0, unclampedT(point, a, b)))
}

export function unclampedT(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-6) return 0
  return ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function crossOnFirst(a: Point, b: Point, c: Point, d: Point): number | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const ex = d.x - c.x
  const ey = d.y - c.y
  const den = dx * ey - dy * ex
  if (Math.abs(den) < 1e-6) return null
  const ox = c.x - a.x
  const oy = c.y - a.y
  const t = (ox * ey - oy * ex) / den
  const u = (ox * dy - oy * dx) / den
  if (u < -0.02 || u > 1.02) return null
  return t
}

export function rayOnSegment(
  origin: Point,
  dx: number,
  dy: number,
  a: Point,
  b: Point,
): number | null {
  const sx = b.x - a.x
  const sy = b.y - a.y
  const den = dx * sy - dy * sx
  if (Math.abs(den) < 1e-8) return null
  const qpx = a.x - origin.x
  const qpy = a.y - origin.y
  const t = (qpx * sy - qpy * sx) / den
  const u = (qpx * dy - qpy * dx) / den
  if (u < -0.001 || u > 1.001) return null
  return t
}

export function linePolygonTs(origin: Point, dir: Point, poly: Point[]): number[] {
  const ts: number[] = []
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i]
    const d = poly[(i + 1) % poly.length]
    const sx = d.x - c.x
    const sy = d.y - c.y
    const den = dir.x * sy - dir.y * sx
    if (Math.abs(den) < 1e-8) continue
    const qpx = c.x - origin.x
    const qpy = c.y - origin.y
    const t = (qpx * sy - qpy * sx) / den
    const u = (qpx * dir.y - qpy * dir.x) / den
    if (u < -0.02 || u > 1.02) continue
    ts.push(t)
  }
  return ts
}

export function projectOnLine(point: Point, origin: Point, dir: Point): number {
  return (point.x - origin.x) * dir.x + (point.y - origin.y) * dir.y
}

export function pointOnLine(origin: Point, dir: Point, t: number): Point {
  return { x: origin.x + dir.x * t, y: origin.y + dir.y * t }
}

export function firstPlaneHit(
  origin: Point,
  edge: Edge,
  planes: Edge[],
): { t: number; edge: number } | null {
  let bestT = Infinity
  let bestEdge = -1
  const di = distToEdge(edge, origin)
  for (const other of planes) {
    if (other.index === edge.index) continue
    const dot = edge.nx * other.nx + edge.ny * other.ny
    const denom = 1 - dot
    if (Math.abs(denom) < 1e-5) continue
    const dj = distToEdge(other, origin)
    const t = (dj - di) / denom
    if (t <= 4 || t >= bestT) continue
    const at = {
      x: origin.x + edge.nx * t,
      y: origin.y + edge.ny * t,
    }
    // Ignore a wall line that does not actually reach this point.
    const along = unclampedT(at, other.a, other.b)
    if (along < -0.05 || along > 1.05) continue
    bestT = t
    bestEdge = other.index
  }
  if (bestEdge < 0) return null
  return { t: bestT, edge: bestEdge }
}

export function distanceToOutline(point: Point, poly: Point[]): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    best = Math.min(best, distanceToSegment(point, a, b))
  }
  return best
}

export function clipHalfplane(poly: Point[], f: (p: Point) => number): Point[] {
  if (poly.length === 0) return []
  const out: Point[] = []
  const tol = 0.8
  for (let i = 0; i < poly.length; i++) {
    const s = poly[i]
    const e = poly[(i + 1) % poly.length]
    const fs = f(s)
    const fe = f(e)
    const sin = fs <= tol
    const ein = fe <= tol
    if (ein) {
      if (!sin) {
        const t = fs / (fs - fe)
        out.push(pointOn(s, e, t))
      }
      out.push(e)
    } else if (sin) {
      const t = fs / (fs - fe)
      out.push(pointOn(s, e, t))
    }
  }
  return out
}

export function longEdges(edges: Edge[]): Edge[] {
  if (edges.length !== 4) return edges
  const pairA = edges[0].len + edges[2].len
  const pairB = edges[1].len + edges[3].len
  return pairA >= pairB ? [edges[0], edges[2]] : [edges[1], edges[3]]
}

export function buildEdges(points: Point[]): Edge[] {
  const edges: Edge[] = []
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const len = distance(a, b) || 1
    let nx = -(b.y - a.y) / len
    let ny = (b.x - a.x) / len
    const mid = lerp(a, b, 0.5)
    const probe = { x: mid.x + nx * 4, y: mid.y + ny * 4 }
    if (!pointInPolygon(probe, points)) {
      nx = -nx
      ny = -ny
    }
    edges.push({
      index: i,
      a,
      b,
      nx,
      ny,
      c: a.x * nx + a.y * ny,
      len,
    })
  }
  return edges
}

export function offsetPolygon(points: Point[], edges: Edge[], dist: number): Point[] | null {
  const lines = edges.map((edge) => {
    const len = edge.len || 1
    return {
      origin: {
        x: edge.a.x - edge.nx * dist,
        y: edge.a.y - edge.ny * dist,
      },
      d: { x: (edge.b.x - edge.a.x) / len, y: (edge.b.y - edge.a.y) / len },
    }
  })
  const out: Point[] = []
  for (let i = 0; i < points.length; i++) {
    const prev = lines[(i - 1 + lines.length) % lines.length]
    const cur = lines[i]
    const hit = lineIntersect(prev.origin, prev.d, cur.origin, cur.d)
    if (!hit) return null
    out.push(hit)
  }
  return out
}

export function lineIntersect(
  p: Point,
  d: Point,
  q: Point,
  e: Point,
): Point | null {
  const den = d.x * e.y - d.y * e.x
  if (Math.abs(den) < 1e-8) return null
  const dx = q.x - p.x
  const dy = q.y - p.y
  const s = (dx * e.y - dy * e.x) / den
  return { x: p.x + d.x * s, y: p.y + d.y * s }
}

export function distToEdge(edge: Edge, p: Point): number {
  return p.x * edge.nx + p.y * edge.ny - edge.c
}

export function isAdjacent(i: number, j: number, n: number): boolean {
  return (i + 1) % n === j || (j + 1) % n === i
}

export function sharedVertex(i: number, j: number, n: number): number {
  if ((i + 1) % n === j) return j
  return i
}

export function pointOn(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

export function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

export function clamp(n: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, n))
}
