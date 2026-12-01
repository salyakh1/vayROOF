import type { Point } from '../../types'
import { PX_PER_METER } from '../../types'
import { distance } from '../geometry'
import type { Edge, RoofFace, RoofModel, SkeletonEdge } from './types'
import { buildEdges, clipHalfplane, distToEdge } from './eave'

export function facesFromSkeleton(edges: Edge[], skeleton: SkeletonEdge[]): RoofFace[] {
  const faces: RoofFace[] = []
  for (const edge of edges) {
    const polygon = traceSlope(edge, skeleton)
    if (polygon && polygon.length >= 3) faces.push({ edgeIndex: edge.index, polygon })
  }
  return faces
}

/** Slope outline: along the hips, valleys and ridges that bound one eave. */
export function traceSlope(edge: Edge, skeleton: SkeletonEdge[]): Point[] | null {
  const used = new Set<SkeletonEdge>()
  const poly: Point[] = [{ x: edge.a.x, y: edge.a.y }]
  let cursor = edge.a
  for (let step = 0; step < skeleton.length + 2; step++) {
    if (poly.length > 1 && distance(cursor, edge.b) < 3) return poly
    let next: { seg: SkeletonEdge; at: Point } | null = null
    for (const seg of skeleton) {
      if (used.has(seg)) continue
      if (seg.sites[0] !== edge.index && seg.sites[1] !== edge.index) continue
      const onA = distance(cursor, seg.a) < 3
      const onB = distance(cursor, seg.b) < 3
      if (!onA && !onB) continue
      next = { seg, at: onA ? seg.b : seg.a }
      break
    }
    if (!next) return null
    used.add(next.seg)
    cursor = next.at
    poly.push({ x: cursor.x, y: cursor.y })
  }
  return null
}

export function buildFaces(points: Point[], planes: Edge[]): RoofFace[] {
  const faces: RoofFace[] = []
  for (const edge of planes) {
    let poly = points.slice()
    // Roof plane of this wall exists only on its inward side.
    poly = clipHalfplane(poly, (p) => -distToEdge(edge, p))
    for (const other of planes) {
      if (other.index === edge.index) continue
      poly = clipHalfplane(poly, (p) => distToEdge(edge, p) - distToEdge(other, p))
      if (poly.length < 3) break
    }
    if (poly.length >= 3) faces.push({ edgeIndex: edge.index, polygon: poly })
  }
  return faces
}

/** Height above the eave, in meters: perpendicular distance to that eave times tan(pitch). */
export function roofHeightAt(model: RoofModel, edgeIndex: number, point: Point): number | null {
  const edge = buildEdges(model.eave)[edgeIndex]
  if (!edge) return null
  const rise = Math.max(0, distToEdge(edge, point)) * Math.tan((model.pitchDeg * Math.PI) / 180)
  return rise / PX_PER_METER
}
