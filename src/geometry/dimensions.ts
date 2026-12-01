import type { MmPoint } from './polygon'

export function spanMm(a: MmPoint, b: MmPoint): number {
  return Math.hypot(b.xMm - a.xMm, b.yMm - a.yMm)
}

/** Bearing from +X, degrees, in the stored plan axes. */
export function bearingDeg(a: MmPoint, b: MmPoint): number {
  const deg = (Math.atan2(b.yMm - a.yMm, b.xMm - a.xMm) * 180) / Math.PI
  return (deg + 360) % 360
}

export function pointAt(origin: MmPoint, angleDeg: number, lengthMm: number): MmPoint {
  const rad = (angleDeg * Math.PI) / 180
  return {
    xMm: origin.xMm + Math.cos(rad) * lengthMm,
    yMm: origin.yMm + Math.sin(rad) * lengthMm,
  }
}
