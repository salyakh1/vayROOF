export type MmPoint = { xMm: number; yMm: number }

export function signedAreaMm(points: MmPoint[]): number {
  let area = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    area += a.xMm * b.yMm - b.xMm * a.yMm
  }
  return area / 2
}

/** Positive signed area is `ccw` in the stored axes. */
export function ringOrientation(points: MmPoint[]): 'ccw' | 'cw' {
  return signedAreaMm(points) >= 0 ? 'ccw' : 'cw'
}

export function polygonAreaMm2(points: MmPoint[]): number {
  return Math.abs(signedAreaMm(points))
}

export function segmentsCross(
  a: MmPoint,
  b: MmPoint,
  c: MmPoint,
  d: MmPoint,
): boolean {
  const side = (p: MmPoint, q: MmPoint, r: MmPoint) =>
    (q.xMm - p.xMm) * (r.yMm - p.yMm) - (q.yMm - p.yMm) * (r.xMm - p.xMm)
  const ab = side(a, b, c) * side(a, b, d)
  const cd = side(c, d, a) * side(c, d, b)
  return ab < -1e-6 && cd < -1e-6
}

export function ringCrossesItself(points: MmPoint[]): boolean {
  const n = points.length
  if (n < 4) return false
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue
      const c = points[j]
      const d = points[(j + 1) % n]
      if (segmentsCross(a, b, c, d)) return true
    }
  }
  return false
}
