import type { Contour, Point, Wall } from '../types'
import { PX_PER_METER } from '../types'

export function distance(a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  return Math.hypot(dx, dy)
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function formatMeters(meters: number): string {
  if (meters < 0.05) return '0 м'
  if (meters < 10) return `${meters.toFixed(2)} м`
  return `${meters.toFixed(1)} м`
}

export function createId(): string {
  return `contour-${crypto.randomUUID().slice(0, 8)}`
}

/** Orthogonal snap: keep axis-aligned wall from last point. */
export function orthoSnap(from: Point, to: Point): Point {
  const dx = Math.abs(to.x - from.x)
  const dy = Math.abs(to.y - from.y)
  if (dx >= dy) return { x: to.x, y: from.y }
  return { x: from.x, y: to.y }
}

export function getWalls(contour: Contour, includeOpenTail = false): Wall[] {
  const { points, closed } = contour
  if (points.length < 2) return []

  const edges: Array<[Point, Point]> = []
  for (let i = 0; i < points.length - 1; i++) {
    edges.push([points[i], points[i + 1]])
  }
  if (closed && points.length >= 3) {
    edges.push([points[points.length - 1], points[0]])
  } else if (includeOpenTail) {
    // no extra edge
  }

  return edges.map(([start, end], index) => {
    const lengthPx = distance(start, end)
    const center = midpoint(start, end)
    const dx = end.x - start.x
    const dy = end.y - start.y
    const len = lengthPx || 1
    const nx = -dy / len
    const ny = dx / len
    const toCenterFromStartM = distance(start, center) / PX_PER_METER
    const toCenterFromEndM = distance(end, center) / PX_PER_METER
    return {
      index,
      start,
      end,
      center,
      normal: { x: nx, y: ny },
      lengthPx,
      lengthM: lengthPx / PX_PER_METER,
      toCenterFromStartM,
      toCenterFromEndM,
    }
  })
}

/** Distance from point to segment; returns world-space distance. */
export function distanceToSegment(
  point: Point,
  a: Point,
  b: Point,
): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-8) return distance(point, a)
  let t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  return distance(point, { x: a.x + t * dx, y: a.y + t * dy })
}

export function findWallAtPoint(
  point: Point,
  contours: Contour[],
  maxDistWorld: number,
): { contour: Contour; wall: Wall } | null {
  let best: { contour: Contour; wall: Wall; dist: number } | null = null

  for (let i = contours.length - 1; i >= 0; i--) {
    const contour = contours[i]
    if (!contour.closed) continue
    const walls = getWallsOutward(contour)
    for (const wall of walls) {
      const dist = distanceToSegment(point, wall.start, wall.end)
      if (dist > maxDistWorld) continue
      if (!best || dist < best.dist) {
        best = { contour, wall, dist }
      }
    }
  }

  return best ? { contour: best.contour, wall: best.wall } : null
}

/** Flip wall normals so labels sit outside the filled contour. */
export function getWallsOutward(contour: Contour): Wall[] {
  const walls = getWalls(contour)
  if (!contour.closed || contour.points.length < 3) return walls

  return walls.map((wall) => {
    const test = {
      x: wall.center.x + wall.normal.x * 6,
      y: wall.center.y + wall.normal.y * 6,
    }
    const inside = pointInPolygon(test, contour.points)
    if (inside) {
      return {
        ...wall,
        normal: { x: -wall.normal.x, y: -wall.normal.y },
      }
    }
    return wall
  })
}

export function pointInPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x
    const yi = polygon[i].y
    const xj = polygon[j].x
    const yj = polygon[j].y
    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + Number.EPSILON) + xi
    if (intersect) inside = !inside
  }
  return inside
}

export function perimeterM(contour: Contour): number {
  return getWalls(contour).reduce((sum, w) => sum + w.lengthM, 0)
}

export function totalLengthLabel(contour: Contour): string {
  const walls = getWalls(contour)
  if (walls.length === 0) return '—'
  return `${walls.length} стен · ${formatMeters(perimeterM(contour))}`
}

export function findContourAtPoint(
  point: Point,
  contours: Contour[],
): Contour | null {
  for (let i = contours.length - 1; i >= 0; i--) {
    const c = contours[i]
    if (!c.closed || c.points.length < 3) continue
    if (pointInPolygon(point, c.points)) return c
  }
  return null
}
