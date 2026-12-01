import type { Point } from '../../types'
import { PX_PER_METER } from '../../types'
import { distance, distanceToSegment } from '../geometry'
import type { AddedTimber, NodeShift, RidgeEdit, RidgeEndStretch, RidgeTune, RoofModel, RoofNode, SkeletonEdge, TimberMember } from './types'
import { buildEdges, clamp, lerp, longEdges, midpoint, projectT } from './eave'
import { buildFaces, facesFromSkeleton } from './faces'
import { makeMember, refreshMember } from './rafters'

/** Same numbering as the plan tags: long ridges, in skeleton order, from 1. */
export function ridgeIdentity(
  model: RoofModel,
  start: Point,
  end: Point,
): { n: number; index: number } | null {
  let n = 0
  let bestN = 0
  let bestIndex = -1
  let bestScore = Infinity
  for (let index = 0; index < model.skeleton.length; index++) {
    const seg = model.skeleton[index]
    if (seg.kind !== 'ridge') continue
    if (distance(seg.a, seg.b) < 8) continue
    n += 1
    const direct = distance(start, seg.a) + distance(end, seg.b)
    const flipped = distance(start, seg.b) + distance(end, seg.a)
    const score = Math.min(direct, flipped)
    if (score < bestScore) {
      bestScore = score
      bestN = n
      bestIndex = index
    }
  }
  if (bestIndex < 0 || bestScore > 40) return null
  return { n: bestN, index: bestIndex }
}

export function longestRidgeIndex(model: RoofModel): number {
  let best = -1
  let bestLen = 0
  model.skeleton.forEach((seg, index) => {
    if (seg.kind !== 'ridge') return
    const plan = distance(seg.a, seg.b)
    if (plan > bestLen) {
      bestLen = plan
      best = index
    }
  })
  return best
}

export function hitRidgeHandle(
  point: Point,
  model: RoofModel,
  bodyPx: number,
  endPx: number,
): { ridgeIndex: number; part: 'body' | 'end'; end: 'a' | 'b' | null } | null {
  let endHit: { ridgeIndex: number; part: 'end'; end: 'a' | 'b'; dist: number } | null = null
  let bodyHit: { ridgeIndex: number; part: 'body'; end: null; dist: number } | null = null

  model.skeleton.forEach((seg, ridgeIndex) => {
    if (seg.kind !== 'ridge') return
    if (distance(seg.a, seg.b) < 8) return
    const ends: Array<{ end: 'a' | 'b'; p: Point }> = [
      { end: 'a', p: seg.a },
      { end: 'b', p: seg.b },
    ]
    for (const item of ends) {
      const dist = distance(point, item.p)
      if (dist <= endPx && (!endHit || dist < endHit.dist)) {
        endHit = { ridgeIndex, part: 'end', end: item.end, dist }
      }
    }
    const body = distanceToSegment(point, seg.a, seg.b)
    if (body <= bodyPx && (!bodyHit || body < bodyHit.dist)) {
      bodyHit = { ridgeIndex, part: 'body', end: null, dist: body }
    }
  })

  return endHit ?? bodyHit
}

/**
 * Shift or rotate a ridge. Eave ends of rafters stay put.
 * Heads that sat on that ridge, or on hips/valleys tied to it, follow.
 */
export function applyRidgeEdit(model: RoofModel, edit: RidgeEdit | null): RoofModel {
  if (!model.ok || !edit) return model
  const scale = edit.lengthScale ?? 1
  if (
    Math.abs(edit.dx) < 0.5 &&
    Math.abs(edit.dy) < 0.5 &&
    Math.abs(edit.rotation) < 0.002 &&
    Math.abs(scale - 1) < 0.002
  ) {
    return model
  }

  const ridge = model.skeleton[edit.ridgeIndex]
  if (!ridge || ridge.kind !== 'ridge') return model
  if (distance(ridge.a, ridge.b) < 8) return model

  const mid = midpoint(ridge.a, ridge.b)
  const cos = Math.cos(edit.rotation)
  const sin = Math.sin(edit.rotation)
  const spin = (p: Point): Point => {
    const x = (p.x - mid.x) * scale
    const y = (p.y - mid.y) * scale
    return {
      x: mid.x + x * cos - y * sin + edit.dx,
      y: mid.y + x * sin + y * cos + edit.dy,
    }
  }
  const newA = spin(ridge.a)
  const newB = spin(ridge.b)

  type Link = {
    oldA: Point
    oldB: Point
    newA: Point
    newB: Point
    z0: number
    z1: number
  }
  const links: Link[] = []

  const skeleton = model.skeleton.map((seg, index) => {
    if (index === edit.ridgeIndex) {
      const next = retie(seg, newA, newB, seg.z0, seg.z1)
      links.push({ oldA: seg.a, oldB: seg.b, newA, newB, z0: seg.z0, z1: seg.z1 })
      return next
    }
    const ta = attachT(seg.a, ridge)
    const tb = attachT(seg.b, ridge)
    if (ta == null && tb == null) return seg
    const a = ta == null ? seg.a : lerp(newA, newB, ta)
    const b = tb == null ? seg.b : lerp(newA, newB, tb)
    const z0 = ta == null ? seg.z0 : ridge.z0 + (ridge.z1 - ridge.z0) * ta
    const z1 = tb == null ? seg.z1 : ridge.z0 + (ridge.z1 - ridge.z0) * tb
    links.push({ oldA: seg.a, oldB: seg.b, newA: a, newB: b, z0, z1 })
    return retie(seg, a, b, z0, z1)
  })

  const members = model.members.map((member) => {
    if (member.type === 'mauerlat') return member
    const startHit = remapOnto(member.start, links)
    const endHit = remapOnto(member.end, links)
    if (!startHit && !endHit) return member
    return refreshMember(
      member,
      startHit?.p ?? member.start,
      endHit?.p ?? member.end,
      startHit?.z ?? member.z0,
      endHit?.z ?? member.z1,
    )
  })

  const ridgeHeightM =
    members.reduce((maxZ, member) => Math.max(maxZ, member.z0, member.z1), 0) /
    PX_PER_METER
  const eaveEdges = buildEdges(model.eave)
  const traced = facesFromSkeleton(eaveEdges, skeleton)
  const faces =
    traced.length > 0
      ? traced
      : model.modeUsed === 'gable'
        ? buildFaces(model.eave, longEdges(eaveEdges))
        : model.faces

  return {
    ...model,
    skeleton,
    members,
    faces,
    ridgeHeightM,
    ridgeEdited: true,
  }
}

/**
 * Per ridge, pitch and height stay independent.
 * A new pitch keeps the height and lengthens or shortens the ridge about its centre.
 * A new height keeps the pitch and stretches the slopes up or down with the ridge.
 */
export function applyRidgeTunes(model: RoofModel, tunes: RidgeTune[]): RoofModel {
  let current = model
  for (const tune of tunes) current = applyOneRidgeTune(current, tune)
  return current
}

/** Lengthen or shorten one end. The opposite end keeps its place. */
export function applyRidgeEnds(model: RoofModel, stretches: RidgeEndStretch[]): RoofModel {
  let current = model
  for (const stretch of stretches) current = stretchRidgeEnds(current, stretch)
  return current
}

export function applyOneRidgeTune(model: RoofModel, tune: RidgeTune): RoofModel {
  const ridge = model.skeleton[tune.index]
  if (!model.ok || !ridge || ridge.kind !== 'ridge') return model
  if (distance(ridge.a, ridge.b) < 8) return model
  const pitch = clamp(tune.pitchDeg, 8, 60)
  const base = clamp(model.pitchDeg, 8, 60)
  const lengthScale = clamp(
    Math.tan((pitch * Math.PI) / 180) / Math.tan((base * Math.PI) / 180),
    0.4,
    2.4,
  )
  let next = model
  if (Math.abs(lengthScale - 1) > 0.015) next = scaleRidgeLength(next, tune.index, lengthScale)
  next = shiftRidgeHeight(next, tune.index, tune.heightM)
  return stretchSlopes(next, tune.index, pitch)
}

/** Lengthen one ridge about its centre. Neighbouring ridges keep their place. */
export function scaleRidgeLength(model: RoofModel, index: number, scale: number): RoofModel {
  const ridge = model.skeleton[index]
  if (!ridge || ridge.kind !== 'ridge') return model
  const mid = midpoint(ridge.a, ridge.b)
  const spin = (p: Point): Point => ({
    x: mid.x + (p.x - mid.x) * scale,
    y: mid.y + (p.y - mid.y) * scale,
  })
  const newA = spin(ridge.a)
  const newB = spin(ridge.b)
  const links: Array<{
    oldA: Point
    oldB: Point
    newA: Point
    newB: Point
    z0: number
    z1: number
  }> = []
  const skeleton = model.skeleton.map((seg, i) => {
    if (i === index) {
      const next = retie(seg, newA, newB, seg.z0, seg.z1)
      links.push({ oldA: seg.a, oldB: seg.b, newA, newB, z0: seg.z0, z1: seg.z1 })
      return next
    }
    if (seg.kind === 'ridge') return seg
    const ta = attachT(seg.a, ridge)
    const tb = attachT(seg.b, ridge)
    if (ta == null && tb == null) return seg
    const a = ta == null ? seg.a : lerp(newA, newB, ta)
    const b = tb == null ? seg.b : lerp(newA, newB, tb)
    const z0 = ta == null ? seg.z0 : ridge.z0 + (ridge.z1 - ridge.z0) * ta
    const z1 = tb == null ? seg.z1 : ridge.z0 + (ridge.z1 - ridge.z0) * tb
    links.push({ oldA: seg.a, oldB: seg.b, newA: a, newB: b, z0, z1 })
    return retie(seg, a, b, z0, z1)
  })
  const members = model.members.map((member) => {
    if (member.type === 'mauerlat') return member
    if (member.type === 'ridge-board') {
      const owns =
        distanceToSegment(member.start, ridge.a, ridge.b) <= 8 &&
        distanceToSegment(member.end, ridge.a, ridge.b) <= 8
      if (!owns) return member
      return refreshMember(member, spin(member.start), spin(member.end), member.z0, member.z1)
    }
    const startHit = remapOnto(member.start, links)
    const endHit = remapOnto(member.end, links)
    if (!startHit && !endHit) return member
    return refreshMember(
      member,
      startHit?.p ?? member.start,
      endHit?.p ?? member.end,
      startHit?.z ?? member.z0,
      endHit?.z ?? member.z1,
    )
  })
  const eaveEdges = buildEdges(model.eave)
  const traced = facesFromSkeleton(eaveEdges, skeleton)
  return {
    ...model,
    skeleton,
    members,
    faces: traced.length > 0 ? traced : model.faces,
    ridgeEdited: true,
  }
}

export function stretchRidgeEnds(model: RoofModel, stretch: RidgeEndStretch): RoofModel {
  const ridge = model.skeleton[stretch.index]
  if (!model.ok || !ridge || ridge.kind !== 'ridge') return model
  const len = distance(ridge.a, ridge.b)
  if (len < 8) return model
  if (Math.abs(stretch.endA) < 0.01 && Math.abs(stretch.endB) < 0.01) return model
  let extraA = clamp(stretch.endA, -6, 8) * PX_PER_METER
  let extraB = clamp(stretch.endB, -6, 8) * PX_PER_METER
  if (len + extraA + extraB < 16) {
    const over = 16 - (len + extraA + extraB)
    if (extraA <= extraB) extraA += over
    else extraB += over
  }
  const ux = (ridge.b.x - ridge.a.x) / len
  const uy = (ridge.b.y - ridge.a.y) / len
  const newA = { x: ridge.a.x - ux * extraA, y: ridge.a.y - uy * extraA }
  const newB = { x: ridge.b.x + ux * extraB, y: ridge.b.y + uy * extraB }
  const shiftA = { x: newA.x - ridge.a.x, y: newA.y - ridge.a.y }
  const shiftB = { x: newB.x - ridge.b.x, y: newB.y - ridge.b.y }
  const links: Array<{
    oldA: Point
    oldB: Point
    newA: Point
    newB: Point
    z0: number
    z1: number
  }> = []
  const skeleton = model.skeleton.map((seg, i) => {
    if (i === stretch.index) {
      const next = retie(seg, newA, newB, seg.z0, seg.z1)
      links.push({ oldA: seg.a, oldB: seg.b, newA, newB, z0: seg.z0, z1: seg.z1 })
      return next
    }
    if (seg.kind === 'ridge') return seg
    const ta = attachT(seg.a, ridge)
    const tb = attachT(seg.b, ridge)
    if (ta == null && tb == null) return seg
    const a = ta == null ? seg.a : lerp(newA, newB, ta)
    const b = tb == null ? seg.b : lerp(newA, newB, tb)
    const z0 = ta == null ? seg.z0 : ridge.z0 + (ridge.z1 - ridge.z0) * ta
    const z1 = tb == null ? seg.z1 : ridge.z0 + (ridge.z1 - ridge.z0) * tb
    links.push({ oldA: seg.a, oldB: seg.b, newA: a, newB: b, z0, z1 })
    return retie(seg, a, b, z0, z1)
  })
  const members = model.members.map((member) => {
    if (member.type === 'mauerlat') return member
    if (member.type === 'ridge-board') {
      const owns =
        distanceToSegment(member.start, ridge.a, ridge.b) <= 8 &&
        distanceToSegment(member.end, ridge.a, ridge.b) <= 8
      if (!owns) return member
      const follow = (p: Point) => {
        const useA = distance(p, ridge.a) <= distance(p, ridge.b)
        const shift = useA ? shiftA : shiftB
        return { x: p.x + shift.x, y: p.y + shift.y }
      }
      return refreshMember(member, follow(member.start), follow(member.end), member.z0, member.z1)
    }
    const startHit = remapOnto(member.start, links)
    const endHit = remapOnto(member.end, links)
    if (!startHit && !endHit) return member
    return refreshMember(
      member,
      startHit?.p ?? member.start,
      endHit?.p ?? member.end,
      startHit?.z ?? member.z0,
      endHit?.z ?? member.z1,
    )
  })
  const eaveEdges = buildEdges(model.eave)
  const traced = facesFromSkeleton(eaveEdges, skeleton)
  return {
    ...model,
    skeleton,
    members,
    faces: traced.length > 0 ? traced : model.faces,
    ridgeEdited: true,
  }
}

export function shiftRidgeHeight(model: RoofModel, index: number, heightM: number): RoofModel {
  const ridge = model.skeleton[index]
  if (!ridge || ridge.kind !== 'ridge') return model
  const dz = heightM * PX_PER_METER - (ridge.z0 + ridge.z1) / 2
  if (Math.abs(dz) < 0.8) return model
  const links: Array<{
    oldA: Point
    oldB: Point
    newA: Point
    newB: Point
    z0: number
    z1: number
  }> = []
  const skeleton = model.skeleton.map((seg, i) => {
    if (i === index) {
      const next = retie(seg, seg.a, seg.b, seg.z0 + dz, seg.z1 + dz)
      links.push({ oldA: seg.a, oldB: seg.b, newA: seg.a, newB: seg.b, z0: next.z0, z1: next.z1 })
      return next
    }
    if (seg.kind === 'ridge') return seg
    const onA = attachT(seg.a, ridge) != null
    const onB = attachT(seg.b, ridge) != null
    if (!onA && !onB) return seg
    const next = retie(seg, seg.a, seg.b, seg.z0 + (onA ? dz : 0), seg.z1 + (onB ? dz : 0))
    links.push({ oldA: seg.a, oldB: seg.b, newA: seg.a, newB: seg.b, z0: next.z0, z1: next.z1 })
    return next
  })
  const members = model.members.map((member) => {
    if (member.type === 'mauerlat' || member.type === 'ridge-board') return member
    const startHit = remapOnto(member.start, links)
    const endHit = remapOnto(member.end, links)
    if (!startHit && !endHit) return member
    return refreshMember(
      member,
      member.start,
      member.end,
      startHit?.z ?? member.z0,
      endHit?.z ?? member.z1,
    )
  })
  const ridgeBoard = model.members.map((member, i) => {
    if (member.type !== 'ridge-board') return members[i]
    const onStart = distanceToSegment(member.start, ridge.a, ridge.b) <= 10
    const onEnd = distanceToSegment(member.end, ridge.a, ridge.b) <= 10
    if (!onStart && !onEnd) return member
    return refreshMember(
      member,
      member.start,
      member.end,
      member.z0 + (onStart ? dz : 0),
      member.z1 + (onEnd ? dz : 0),
    )
  })
  const ridgeHeightM =
    ridgeBoard.reduce((maxZ, member) => Math.max(maxZ, member.z0, member.z1), 0) / PX_PER_METER
  return { ...model, skeleton, members: ridgeBoard, ridgeHeightM, ridgeEdited: true }
}

export function slopeSegments(model: RoofModel, index: number): SkeletonEdge[] {
  const ridge = model.skeleton[index]
  if (!ridge) return []
  return model.skeleton.filter((seg, i) => {
    if (i === index) return true
    if (seg.kind === 'ridge') return false
    return attachT(seg.a, ridge) != null || attachT(seg.b, ridge) != null
  })
}

/** Move rafter feet so the slope angle stays on the given pitch after the ridge moves. */
export function stretchSlopes(model: RoofModel, index: number, pitchDeg: number): RoofModel {
  const lines = slopeSegments(model, index)
  const tanPitch = Math.tan((pitchDeg * Math.PI) / 180)
  if (lines.length === 0 || tanPitch < 0.08) return model
  const onLine = (p: Point) => lines.some((seg) => distanceToSegment(p, seg.a, seg.b) <= 12)
  let changed = false
  const members = model.members.map((member) => {
    if (member.type !== 'common-rafter' && member.type !== 'jack-rafter') return member
    const startOn = onLine(member.start)
    const endOn = onLine(member.end)
    if (startOn === endOn) return member
    const head = startOn ? member.start : member.end
    const foot = startOn ? member.end : member.start
    const zHead = startOn ? member.z0 : member.z1
    const zFoot = startOn ? member.z1 : member.z0
    const rise = Math.abs(zHead - zFoot)
    const run = rise / tanPitch
    const dx = foot.x - head.x
    const dy = foot.y - head.y
    const len = Math.hypot(dx, dy)
    if (len < 1 || run < 4 || Math.abs(run - len) < 4) return member
    const clamped = Math.min(len * 4, Math.max(len * 0.25, run))
    const nextFoot = {
      x: head.x + (dx / len) * clamped,
      y: head.y + (dy / len) * clamped,
    }
    changed = true
    if (startOn) return refreshMember(member, head, nextFoot, zHead, zFoot)
    return refreshMember(member, nextFoot, head, zFoot, zHead)
  })
  if (!changed) return model
  return { ...model, members, ridgeEdited: true }
}

export function retie(
  seg: SkeletonEdge,
  a: Point,
  b: Point,
  z0: number,
  z1: number,
): SkeletonEdge {
  return {
    ...seg,
    a,
    b,
    z0,
    z1,
    lengthM: Math.hypot(distance(a, b), z1 - z0) / PX_PER_METER,
  }
}

export function attachT(point: Point, ridge: SkeletonEdge): number | null {
  if (distanceToSegment(point, ridge.a, ridge.b) > 10) return null
  return projectT(point, ridge.a, ridge.b)
}

export function remapOnto(
  point: Point,
  links: Array<{
    oldA: Point
    oldB: Point
    newA: Point
    newB: Point
    z0: number
    z1: number
  }>,
): { p: Point; z: number } | null {
  let best: { p: Point; z: number } | null = null
  let bestD = 10
  for (const link of links) {
    const dist = distanceToSegment(point, link.oldA, link.oldB)
    if (dist > bestD) continue
    bestD = dist
    const t = projectT(point, link.oldA, link.oldB)
    best = {
      p: lerp(link.newA, link.newB, t),
      z: link.z0 + (link.z1 - link.z0) * t,
    }
  }
  return best
}

export function findMemberAt(
  point: Point,
  members: TimberMember[],
  maxDist: number,
): TimberMember | null {
  let best: TimberMember | null = null
  let bestD = maxDist
  for (const member of members) {
    const d = distanceToSegment(point, member.start, member.end)
    if (d < bestD) {
      bestD = d
      best = member
    }
  }
  return best
}

/** Pitch that brings the current ridge to a chosen height, in meters. */
export function pitchForRidgeHeight(
  pitchDeg: number,
  ridgeHeightM: number,
  targetM: number,
): number {
  if (ridgeHeightM < 0.05 || targetM < 0.05) return pitchDeg
  const rise = Math.tan((pitchDeg * Math.PI) / 180) * (targetM / ridgeHeightM)
  const deg = (Math.atan(rise) * 180) / Math.PI
  return Math.min(60, Math.max(8, deg))
}

/** Eave corners that do not yet have a hip rafter. */
export function missingHipCorners(model: RoofModel): number[] {
  if (!model.ok) return []
  const hips = model.members.filter((member) => member.type === 'hip-rafter')
  const missing: number[] = []
  model.eave.forEach((corner, index) => {
    const taken = hips.some(
      (hip) => distance(hip.start, corner) < 16 || distance(hip.end, corner) < 16,
    )
    if (!taken) missing.push(index)
  })
  return missing
}

/** Meeting points of the ridge, hips and valleys. */
export function roofNodes(model: RoofModel): RoofNode[] {
  if (!model.ok) return []
  const ends: Array<{ x: number; y: number; z: number }> = []
  for (const seg of model.skeleton) {
    if (seg.kind === 'verge' || distance(seg.a, seg.b) < 2) continue
    ends.push({ x: seg.a.x, y: seg.a.y, z: seg.z0 })
    ends.push({ x: seg.b.x, y: seg.b.y, z: seg.z1 })
  }
  const clusters: Array<{ x: number; y: number; z: number; n: number }> = []
  for (const end of ends) {
    const hit = clusters.find((cluster) => Math.hypot(cluster.x - end.x, cluster.y - end.y) < 8)
    if (!hit) {
      clusters.push({ ...end, n: 1 })
      continue
    }
    hit.x = (hit.x * hit.n + end.x) / (hit.n + 1)
    hit.y = (hit.y * hit.n + end.y) / (hit.n + 1)
    hit.z = (hit.z * hit.n + end.z) / (hit.n + 1)
    hit.n += 1
  }
  return clusters.map((cluster) => ({
    x: cluster.x,
    y: cluster.y,
    z: cluster.z,
    degree: cluster.n,
    open: cluster.n < 2,
  }))
}

/** Move every board that ends on these joints. */
export function applyNodeShifts(model: RoofModel, shifts: NodeShift[]): RoofModel {
  const active = shifts.filter((shift) => Math.hypot(shift.dx, shift.dy) > 0.5)
  if (!model.ok || active.length === 0) return model
  const move = (point: Point): Point => {
    const hit = active.find((shift) => Math.hypot(point.x - shift.x, point.y - shift.y) < 8)
    if (!hit) return point
    return { x: point.x + hit.dx, y: point.y + hit.dy }
  }
  const skeleton = model.skeleton.map((seg) => {
    const a = move(seg.a)
    const b = move(seg.b)
    if (a === seg.a && b === seg.b) return seg
    return retie(seg, a, b, seg.z0, seg.z1)
  })
  const members = model.members.map((member) => {
    if (member.type === 'mauerlat') return member
    const start = move(member.start)
    const end = move(member.end)
    if (start === member.start && end === member.end) return member
    return refreshMember(member, start, end, member.z0, member.z1)
  })
  const traced = facesFromSkeleton(buildEdges(model.eave), skeleton)
  return {
    ...model,
    skeleton,
    members,
    faces: traced.length > 0 ? traced : model.faces,
    ridgeEdited: true,
  }
}

/** Screen point back to the roof before joint drags, so a new board stays tied to the joint. */
export function unshiftPoint(point: Point, shifts: NodeShift[]): Point {
  const hit = shifts.find(
    (shift) => Math.hypot(shift.x + shift.dx - point.x, shift.y + shift.dy - point.y) < 8,
  )
  if (!hit) return point
  return { x: hit.x, y: hit.y }
}

/** Boards the user added between joints. */
export function withAddedMembers(model: RoofModel, added: AddedTimber[]): RoofModel {
  if (!model.ok || added.length === 0) return model
  const members = [...model.members]
  const skeleton = [...model.skeleton]
  for (const item of added) {
    if (distance(item.start, item.end) < 8) continue
    members.push(makeMember(item.id, item.type, item.start, item.end, item.z0, item.z1))
    if (item.type === 'ridge-board') {
      skeleton.push({
        kind: 'ridge',
        a: { ...item.start },
        b: { ...item.end },
        z0: item.z0,
        z1: item.z1,
        lengthM: Math.hypot(distance(item.start, item.end), item.z1 - item.z0) / PX_PER_METER,
        sites: [-1, -1],
      })
    }
  }
  return { ...model, members, skeleton }
}

/** Hip from an eave corner into the nearest ridge end. */
export function withCornerHips(model: RoofModel, corners: number[]): RoofModel {
  if (!model.ok || corners.length === 0) return model
  const hips = model.members.filter((member) => member.type === 'hip-rafter')
  const ridges = model.skeleton.filter(
    (seg) => seg.kind === 'ridge' && distance(seg.a, seg.b) > 8,
  )
  const extra: TimberMember[] = []
  for (const index of corners) {
    const origin = model.eave[index]
    if (!origin) continue
    const taken = hips.some(
      (hip) => distance(hip.start, origin) < 16 || distance(hip.end, origin) < 16,
    )
    if (taken || extra.some((hip) => distance(hip.start, origin) < 16)) continue
    const head = ridgeHead(origin, ridges, model)
    if (!head) continue
    extra.push(makeMember(`corner-hip-${index}`, 'hip-rafter', origin, head.p, 0, head.z))
  }
  if (extra.length === 0) return model
  return { ...model, members: [...model.members, ...extra] }
}

export function ridgeHead(
  origin: Point,
  ridges: SkeletonEdge[],
  model: RoofModel,
): { p: Point; z: number } | null {
  let best: { p: Point; z: number; d: number } | null = null
  for (const seg of ridges) {
    for (const end of [
      { p: seg.a, z: seg.z0 },
      { p: seg.b, z: seg.z1 },
    ]) {
      const d = distance(origin, end.p)
      if (!best || d < best.d) best = { ...end, d }
    }
  }
  if (best) return best
  const heads = model.members.filter(
    (member) =>
      member.type === 'hip-rafter' &&
      !model.eave.some((corner) => distance(member.end, corner) < 16),
  )
  if (heads.length === 0) return null
  const p = {
    x: heads.reduce((sum, member) => sum + member.end.x, 0) / heads.length,
    y: heads.reduce((sum, member) => sum + member.end.y, 0) / heads.length,
  }
  const z = heads.reduce((sum, member) => sum + member.z1, 0) / heads.length
  return { p, z }
}
