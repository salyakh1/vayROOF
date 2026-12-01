import type { Point } from '../../types'
import { distanceToSegment } from '../geometry'
import type { RoofModel } from './types'

function polygonArea(poly: Point[]): number {
  let sum = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

function finitePoint(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y)
}

/** Geometry problems on a built roof. An invalid plan returns its own errors. */
export function validateRoof(model: RoofModel): string[] {
  if (!model.ok) return model.errors.slice()
  const issues: string[] = []
  model.skeleton.forEach((seg, index) => {
    const finite =
      finitePoint(seg.a) &&
      finitePoint(seg.b) &&
      Number.isFinite(seg.z0) &&
      Number.isFinite(seg.z1) &&
      Number.isFinite(seg.lengthM)
    if (!finite) issues.push(`ребро ${index} без конечной геометрии`)
  })
  const lines = model.skeleton.filter((seg) => seg.kind !== 'verge')
  for (const member of model.members) {
    if (
      !finitePoint(member.start) ||
      !finitePoint(member.end) ||
      !Number.isFinite(member.lengthM) ||
      member.lengthM <= 0
    ) {
      issues.push(`${member.id} без длины`)
    }
    if (
      member.type !== 'common-rafter' &&
      member.type !== 'jack-rafter' &&
      member.type !== 'verge-rafter'
    ) {
      continue
    }
    const meets = lines.some((seg) => distanceToSegment(member.end, seg.a, seg.b) < 8)
    if (!meets) issues.push(`${member.id} не упирается в ребро`)
  }
  for (const face of model.faces) {
    const solid =
      face.polygon.length >= 3 &&
      polygonArea(face.polygon) >= 1 &&
      face.polygon.every(finitePoint)
    if (!solid) issues.push(`скат ${face.edgeIndex + 1} без площади`)
  }
  return issues
}
