import type { Point } from '../../types'
import { PX_PER_METER } from '../../types'
import { distance, pointInPolygon } from '../geometry'
import type { Edge, RafterHit, RoofMode, SkeletonEdge, SkeletonKind, TimberMember, TimberType } from './types'
import { crossOnFirst, distToEdge, firstPlaneHit, isAdjacent, lerp, rayOnSegment } from './eave'
import { traceSlope } from './faces'

export const EPS = 1e-6

export function refreshMember(
  member: TimberMember,
  start: Point,
  end: Point,
  z0: number,
  z1: number,
): TimberMember {
  const plan = distance(start, end)
  const dz = z1 - z0
  const slope = (Math.atan2(Math.abs(dz), Math.max(plan, EPS)) * 180) / Math.PI
  const flat = member.type === 'ridge-board'
  return {
    ...member,
    start,
    end,
    z0,
    z1,
    lengthM: Math.hypot(plan, dz) / PX_PER_METER,
    slopeDeg: flat ? 0 : slope,
    plumbCutDeg: flat ? 90 : slope,
  }
}

export function raftersAlongSkeleton(
  edges: Edge[],
  skeleton: SkeletonEdge[],
  spacingPx: number,
  k: number,
  gableEdge: number | null = null,
): TimberMember[] {
  const members: TimberMember[] = []
  let n = 0
  for (const edge of edges) {
    if (edge.index === gableEdge) continue
    const gaps = Math.max(1, Math.round(edge.len / spacingPx))
    const step = edge.len / gaps
    for (let i = 0; i < gaps; i++) {
      const origin = lerp(edge.a, edge.b, (step * (i + 0.5)) / edge.len)
      let bestT = Infinity
      let bestKind: SkeletonKind = 'ridge'
      let bestSeg: SkeletonEdge | null = null
      for (const seg of skeleton) {
        if (seg.kind === 'verge') continue
        const t = rayOnSegment(origin, edge.nx, edge.ny, seg.a, seg.b)
        if (t != null && t > 4 && t < bestT) {
          bestT = t
          bestKind = seg.kind
          bestSeg = seg
        }
      }
      if (!Number.isFinite(bestT) || !bestSeg) continue
      const end = { x: origin.x + edge.nx * bestT, y: origin.y + edge.ny * bestT }
      const type: TimberType = bestKind === 'ridge' ? 'common-rafter' : 'jack-rafter'
      const along = zOnSkeleton(bestSeg, end)
      members.push(makeMember(`${type}-${n++}`, type, origin, end, 0, Number.isFinite(along) ? along : bestT * k))
    }
  }
  return members
}

/** Cut a rafter where a valley crosses it before its far end. */
export function trimRaftersToValleys(members: TimberMember[], skeleton: SkeletonEdge[]): TimberMember[] {
  const valleys = skeleton.filter((seg) => seg.kind === 'valley' && distance(seg.a, seg.b) > 12)
  if (valleys.length === 0) return members
  return members.map((member) => {
    if (member.type !== 'common-rafter' && member.type !== 'jack-rafter') return member
    let bestU = 1
    let hit: Point | null = null
    let host: SkeletonEdge | null = null
    for (const valley of valleys) {
      const u = crossOnFirst(member.start, member.end, valley.a, valley.b)
      if (u == null || u < 0.12 || u > bestU - 0.02) continue
      bestU = u
      hit = lerp(member.start, member.end, u)
      host = valley
    }
    if (!hit || !host) return member
    const zHead = zOnSkeleton(host, hit)
    const cut = refreshMember(member, member.start, hit, member.z0, zHead)
    return member.type === 'common-rafter' ? { ...cut, type: 'jack-rafter' } : cut
  })
}

/**
 * Jacks that fill the triangle a valley cuts off from the eave:
 * foot on the valley, head on the ridge or hip of that slope.
 */
export function valleyToRidgeJacks(
  edges: Edge[],
  skeleton: SkeletonEdge[],
  spacingPx: number,
  existing: TimberMember[],
): TimberMember[] {
  const extra: TimberMember[] = []
  let n = 0
  const taken = existing
    .filter((member) => member.type === 'jack-rafter' || member.type === 'common-rafter')
    .map((member) => ({ start: member.start, end: member.end }))
  for (const valley of skeleton) {
    if (valley.kind !== 'valley') continue
    const run = distance(valley.a, valley.b)
    if (run < 24) continue
    const vx = (valley.b.x - valley.a.x) / run
    const vy = (valley.b.y - valley.a.y) / run
    for (const edge of edges) {
      const sin = Math.abs(edge.nx * vy - edge.ny * vx)
      if (sin < 0.18) continue
      const step = Math.min(run * 0.45, spacingPx / sin)
      const count = Math.max(1, Math.floor((run - 16) / step))
      for (let i = 1; i <= count; i++) {
        const along = Math.min(run - 8, 8 + i * step)
        const t = along / run
        const foot = lerp(valley.a, valley.b, t)
        let bestT = Infinity
        let host: SkeletonEdge | null = null
        for (const other of skeleton) {
          if (other === valley || (other.kind !== 'ridge' && other.kind !== 'hip')) continue
          const hit = rayOnSegment(foot, edge.nx, edge.ny, other.a, other.b)
          if (hit != null && hit > 10 && hit < bestT) {
            bestT = hit
            host = other
          }
        }
        if (!host) continue
        const head = { x: foot.x + edge.nx * bestT, y: foot.y + edge.ny * bestT }
        const mid = { x: (foot.x + head.x) / 2, y: (foot.y + head.y) / 2 }
        const face = traceSlope(edge, skeleton)
        if (!face || !pointInPolygon(mid, face)) continue
        if (
          taken.some(
            (member) =>
              distance(member.end, head) < spacingPx * 0.35 &&
              distance(member.start, foot) < spacingPx * 0.35,
          )
        ) {
          continue
        }
        extra.push(
          makeMember(
            `jack-rafter-valley-${n++}`,
            'jack-rafter',
            foot,
            head,
            zOnSkeleton(valley, foot),
            zOnSkeleton(host, head),
          ),
        )
        taken.push({ start: foot, end: head })
      }
    }
  }
  return extra
}

export function zOnSkeleton(seg: SkeletonEdge, point: Point): number {
  const dx = seg.b.x - seg.a.x
  const dy = seg.b.y - seg.a.y
  const len2 = dx * dx + dy * dy
  const t = len2 < 1 ? 0 : ((point.x - seg.a.x) * dx + (point.y - seg.a.y) * dy) / len2
  const u = Math.min(1, Math.max(0, t))
  return seg.z0 + (seg.z1 - seg.z0) * u
}

export function buildRafters(
  planeEdges: Edge[],
  allEdges: Edge[],
  spacingPx: number,
  k: number,
  mode: RoofMode,
): { members: TimberMember[]; hits: RafterHit[] } {
  const members: TimberMember[] = []
  const hits: RafterHit[] = []
  const planeSet = new Set(planeEdges.map((e) => e.index))
  let n = 0
  for (const edge of allEdges) {
    if (!planeSet.has(edge.index)) continue
    const gaps = Math.max(1, Math.round(edge.len / spacingPx))
    const step = edge.len / gaps
    for (let i = 0; i < gaps; i++) {
      const s = step * (i + 0.5)
      const t = s / edge.len
      const origin = lerp(edge.a, edge.b, t)
      const hit = firstPlaneHit(origin, edge, planeEdges)
      if (!hit || hit.t < 8) continue
      const end = {
        x: origin.x + edge.nx * hit.t,
        y: origin.y + edge.ny * hit.t,
      }
      const adjacent = isAdjacent(edge.index, hit.edge, allEdges.length)
      const type: TimberType =
        mode === 'gable' || !adjacent ? 'common-rafter' : 'jack-rafter'
      members.push(
        makeMember(`${type}-${n++}`, type, origin, end, 0, hit.t * k),
      )
      hits.push({ source: edge.index, hit: hit.edge, end })
    }
  }
  return { members, hits }
}

export function skeletonMembers(skeleton: SkeletonEdge[]): TimberMember[] {
  return skeleton
    .filter((seg) => seg.kind !== 'verge')
    .map((seg, i) => {
      const type: TimberType =
        seg.kind === 'ridge'
          ? 'ridge-board'
          : seg.kind === 'hip'
            ? 'hip-rafter'
            : 'valley-rafter'
      return makeMember(`${type}-${i}`, type, seg.a, seg.b, seg.z0, seg.z1)
    })
}

export function vergeMembers(skeleton: SkeletonEdge[]): TimberMember[] {
  return skeleton
    .filter((seg) => seg.kind === 'verge')
    .map((seg, i) => makeMember(`verge-${i}`, 'verge-rafter', seg.a, seg.b, seg.z0, seg.z1))
}

export function vergeRafters(
  edges: Edge[],
  planeEdges: Edge[],
  skeleton: SkeletonEdge[],
  k: number,
): TimberMember[] {
  const ridge = skeleton.find((s) => s.kind === 'ridge')
  if (!ridge) return []
  const planeSet = new Set(planeEdges.map((e) => e.index))
  const members: TimberMember[] = []
  let n = 0
  for (const edge of edges) {
    if (planeSet.has(edge.index)) continue
    const mid = lerp(edge.a, edge.b, 0.5)
    let rise = Infinity
    for (const plane of planeEdges) rise = Math.min(rise, distToEdge(plane, mid))
    const z = Math.max(0, rise) * k
    members.push(makeMember(`verge-${n++}`, 'verge-rafter', edge.a, mid, 0, z))
    members.push(makeMember(`verge-${n++}`, 'verge-rafter', edge.b, mid, 0, z))
  }
  return members
}

export function mauerlatMembers(points: Point[], plateZ: number): TimberMember[] {
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length]
    return makeMember(`mauerlat-${i}`, 'mauerlat', a, b, plateZ, plateZ)
  })
}

export function makeMember(
  id: string,
  type: TimberType,
  start: Point,
  end: Point,
  z0: number,
  z1: number,
): TimberMember {
  const plan = distance(start, end)
  const dz = z1 - z0
  const slope = (Math.atan2(Math.abs(dz), Math.max(plan, EPS)) * 180) / Math.PI
  const lengthM = Math.hypot(plan, dz) / PX_PER_METER
  return {
    id,
    type,
    start,
    end,
    z0,
    z1,
    lengthM,
    slopeDeg: type === 'mauerlat' || type === 'ridge-board' ? 0 : slope,
    plumbCutDeg: type === 'mauerlat' || type === 'ridge-board' ? 90 : slope,
  }
}
