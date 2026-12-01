import type { Point } from '../../types'
import { PX_PER_METER } from '../../types'
import { distance } from '../geometry'
import type { CornerKind, PlanAnalysis } from './types'

export function analyzePlan(points: Point[]): PlanAnalysis {
  const errors: string[] = []
  if (points.length < 3) errors.push('Контур не замкнут: нужно минимум 3 угла.')

  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    if (distance(a, b) < 1) errors.push('Есть стена нулевой длины.')
  }

  if (points.length >= 4 && isSelfIntersecting(points)) {
    errors.push('Контур пересекает сам себя. Исправьте план, крыша не строится.')
  }

  const areaPx = Math.abs(signedArea(points))
  const winding = Math.sign(signedArea(points)) || 1
  const corners = points.map((_, i) => cornerAt(points, i, winding))
  const reflexCount = corners.filter((c) => c.kind === 'reflex').length
  const convexCount = corners.filter((c) => c.kind === 'convex').length
  const perimeterM =
    points.reduce((sum, p, i) => {
      const q = points[(i + 1) % points.length]
      return sum + distance(p, q)
    }, 0) / PX_PER_METER

  const isRectangle = detectRectangle(points, corners)

  return {
    valid: errors.length === 0 && points.length >= 3,
    errors,
    areaM2: areaPx / (PX_PER_METER * PX_PER_METER),
    perimeterM,
    isRectangle,
    reflexCount,
    convexCount,
    corners,
  }
}

export function detectRectangle(
  points: Point[],
  corners: PlanAnalysis['corners'],
): boolean {
  if (points.length !== 4) return false
  if (corners.some((c) => c.kind !== 'convex')) return false
  if (corners.some((c) => Math.abs(c.interiorDeg - 90) > 10)) return false
  return true
}

export function cornerAt(points: Point[], index: number, winding: number) {
  const n = points.length
  const prev = points[(index - 1 + n) % n]
  const cur = points[index]
  const next = points[(index + 1) % n]
  const ix = cur.x - prev.x
  const iy = cur.y - prev.y
  const ox = next.x - cur.x
  const oy = next.y - cur.y
  const cross = ix * oy - iy * ox
  const dot = ix * ox + iy * oy
  let turn = Math.atan2(cross, dot)
  if (winding < 0) turn = -turn
  let interior = Math.PI - turn
  if (interior <= 0) interior += Math.PI * 2
  if (interior > Math.PI * 2) interior -= Math.PI * 2
  const interiorDeg = (interior * 180) / Math.PI
  const kind: CornerKind =
    interiorDeg > 190 ? 'reflex' : interiorDeg < 170 ? 'convex' : 'flat'
  return { index, kind, interiorDeg }
}

export function signedArea(points: Point[]): number {
  let area = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    area += a.x * b.y - b.x * a.y
  }
  return area / 2
}

export function isSelfIntersecting(points: Point[]): boolean {
  const n = points.length
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue
      const c = points[j]
      const d = points[(j + 1) % n]
      if (properCross(a, b, c, d)) return true
    }
  }
  return false
}

export function properCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(b.x - a.x, b.y - a.y, c.x - a.x, c.y - a.y)
  const d2 = cross(b.x - a.x, b.y - a.y, d.x - a.x, d.y - a.y)
  const d3 = cross(d.x - c.x, d.y - c.y, a.x - c.x, a.y - c.y)
  const d4 = cross(d.x - c.x, d.y - c.y, b.x - c.x, b.y - c.y)
  return d1 * d2 < 0 && d3 * d4 < 0
}

export function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx
}
