import type { MmPoint } from './polygon'

export type SnapKind = 'endpoint' | 'midpoint' | 'intersection' | 'horizontal' | 'vertical'

export type SnapHit = {
  point: MmPoint
  kind: SnapKind
}

/** First hit wins: endpoint, then midpoint, then a wall crossing, then a level or plumb line. */
export function snapMillimetres(
  raw: MmPoint,
  points: MmPoint[],
  segments: Array<[MmPoint, MmPoint]>,
  from: MmPoint | null,
  ortho: boolean,
  toleranceMm: number,
): SnapHit | null {
  let best: SnapHit | null = null
  let bestDist = toleranceMm
  const take = (point: MmPoint, kind: SnapKind, rank: number) => {
    const dist = Math.hypot(point.xMm - raw.xMm, point.yMm - raw.yMm)
    if (dist > toleranceMm) return
    const score = rank * 100000 + dist
    if (!best || score < bestDist) {
      best = { point, kind }
      bestDist = score
    }
  }
  for (const point of points) take(point, 'endpoint', 0)
  for (const [a, b] of segments) {
    take({ xMm: (a.xMm + b.xMm) / 2, yMm: (a.yMm + b.yMm) / 2 }, 'midpoint', 1)
  }
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      const hit = lineCross(segments[i][0], segments[i][1], segments[j][0], segments[j][1])
      if (hit) take(hit, 'intersection', 2)
    }
  }
  if (ortho && from) {
    take({ xMm: raw.xMm, yMm: from.yMm }, 'horizontal', 3)
    take({ xMm: from.xMm, yMm: raw.yMm }, 'vertical', 3)
  }
  return best
}

function lineCross(a: MmPoint, b: MmPoint, c: MmPoint, d: MmPoint): MmPoint | null {
  const den = (a.xMm - b.xMm) * (c.yMm - d.yMm) - (a.yMm - b.yMm) * (c.xMm - d.xMm)
  if (Math.abs(den) < 1e-6) return null
  const t = ((a.xMm - c.xMm) * (c.yMm - d.yMm) - (a.yMm - c.yMm) * (c.xMm - d.xMm)) / den
  const u = ((a.xMm - c.xMm) * (a.yMm - b.yMm) - (a.yMm - c.yMm) * (a.xMm - b.xMm)) / den
  if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) return null
  return { xMm: a.xMm + t * (b.xMm - a.xMm), yMm: a.yMm + t * (b.yMm - a.yMm) }
}
