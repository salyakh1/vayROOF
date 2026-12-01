import { signedAreaMm, type MmPoint } from './polygon'

/**
 * Parallel ring. Positive distance grows the outline.
 * This is the wall face beside the centre line. The roof still uses the centre ring.
 */
export function offsetRing(points: MmPoint[], distanceMm: number): MmPoint[] | null {
  const n = points.length
  if (n < 3 || !Number.isFinite(distanceMm)) return null
  const outward = signedAreaMm(points) >= 0 ? 1 : -1
  const lines = points.map((a, i) => {
    const b = points[(i + 1) % n]
    const len = Math.hypot(b.xMm - a.xMm, b.yMm - a.yMm) || 1
    const rx = ((b.yMm - a.yMm) / len) * outward
    const ry = (-(b.xMm - a.xMm) / len) * outward
    return {
      x: a.xMm + rx * distanceMm,
      y: a.yMm + ry * distanceMm,
      dx: (b.xMm - a.xMm) / len,
      dy: (b.yMm - a.yMm) / len,
    }
  })
  const out: MmPoint[] = []
  for (let i = 0; i < n; i++) {
    const prev = lines[(i - 1 + n) % n]
    const edge = lines[i]
    const hit = intersect(prev, edge)
    if (!hit) return null
    out.push(hit)
  }
  return out
}

function intersect(
  a: { x: number; y: number; dx: number; dy: number },
  b: { x: number; y: number; dx: number; dy: number },
): MmPoint | null {
  const den = a.dx * b.dy - a.dy * b.dx
  if (Math.abs(den) < 1e-8) return null
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / den
  return { xMm: a.x + a.dx * t, yMm: a.y + a.dy * t }
}
