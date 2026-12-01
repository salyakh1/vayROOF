import type { Point } from '../../types'
import { PX_PER_METER } from '../../types'
import { distance, distanceToSegment, pointInPolygon } from '../geometry'
import { memberTitle } from './build'
import { rayOnSegment } from './eave'
import { boardMarks, formatMm, pxToMm } from './elements'
import type { RoofModel, TimberType } from './types'

/**
 * Links between the plan and the boards already stored on RoofModel.
 * Distances are millimetres. Points stay in the same pixel space as the model.
 */

export type GraphKind = 'corner' | 'wall' | 'eave' | 'slope' | 'gable' | 'member'

export type ReferenceType = 'start' | 'end' | 'nearestCorner' | 'nearestWall' | 'nearestEave' | 'onSlope'

export type PlanSide = 'left' | 'right' | 'up' | 'down' | 'along'

export type GraphElement = {
  id: string
  mark: string
  kind: GraphKind
  memberId?: string
  memberType?: TimberType
  a: Point
  b: Point
  z0: number
  z1: number
  lengthMm: number
  /** Interior angle, degrees, kept at model precision. */
  angleDeg?: number
  /** Highest point of a gable, on the wall line. */
  apex?: Point
  sourceIndex: number
}

export type ElementReference = {
  elementId: string
  referenceType: ReferenceType
  targetId: string
  distanceMm: number
  direction: PlanSide
  /** Point on the target, plan pixels. */
  at: Point
}

export type ElementGraph = {
  elements: GraphElement[]
  references: ElementReference[]
}

const EMPTY: ElementGraph = { elements: [], references: [] }

export function elementGraph(model: RoofModel): ElementGraph {
  if (!model.ok || model.walls.length < 3) return EMPTY
  const elements = collect(model)
  const byId = new Map(elements.map((item) => [item.id, item]))
  const references: ElementReference[] = []
  const seen = new Set<string>()
  const add = (ref: ElementReference) => {
    if (!byId.has(ref.targetId) || ref.elementId === ref.targetId) return
    if (!Number.isFinite(ref.distanceMm) || ref.distanceMm < 0) return
    const key = `${ref.elementId}|${ref.referenceType}|${ref.targetId}`
    if (seen.has(key)) return
    seen.add(key)
    references.push(ref)
  }

  const corners = elements.filter((item) => item.kind === 'corner')
  const walls = elements.filter((item) => item.kind === 'wall')
  const eaves = elements.filter((item) => item.kind === 'eave')
  const slopes = elements.filter((item) => item.kind === 'slope')
  const members = elements.filter((item) => item.kind === 'member')

  for (const wall of walls) {
    const start = corners.find((corner) => corner.sourceIndex === wall.sourceIndex)
    const end = corners.find((corner) => corner.sourceIndex === (wall.sourceIndex + 1) % model.walls.length)
    if (start) add(link(wall, 'start', start, 0, 'along', start.a))
    if (end) add(link(wall, 'end', end, 0, 'along', end.a))
    const eave = eaves.find((item) => item.sourceIndex === wall.sourceIndex)
    if (eave) {
      const mid = midpoint(wall.a, wall.b)
      const hit = project(mid, eave.a, eave.b)
      add(link(wall, 'nearestEave', eave, pxToMm(hit.dist), side(mid, hit.at), hit.at))
    }
  }

  for (const corner of corners) {
    const n = model.walls.length
    const outgoing = walls.find((wall) => wall.sourceIndex === corner.sourceIndex)
    const incoming = walls.find((wall) => wall.sourceIndex === (corner.sourceIndex - 1 + n) % n)
    if (outgoing) add(link(corner, 'start', outgoing, 0, 'along', corner.a))
    if (incoming) add(link(corner, 'end', incoming, 0, 'along', corner.a))
  }

  for (const slope of slopes) {
    const eave = eaves.find((item) => item.sourceIndex === slope.sourceIndex)
    if (eave) add(link(slope, 'start', eave, 0, 'along', midpoint(eave.a, eave.b)))
  }

  for (const gable of elements.filter((item) => item.kind === 'gable')) {
    const wall = walls.find((item) => item.sourceIndex === gable.sourceIndex)
    if (wall) add(link(gable, 'nearestWall', wall, 0, 'along', midpoint(wall.a, wall.b)))
    const start = corners.find((corner) => corner.sourceIndex === gable.sourceIndex)
    const end = corners.find((corner) => corner.sourceIndex === (gable.sourceIndex + 1) % model.walls.length)
    if (start) add(link(gable, 'start', start, 0, 'along', start.a))
    if (end) add(link(gable, 'end', end, 0, 'along', end.a))
    if (gable.apex) {
      const ridge = closestMember(gable.apex, members, 'ridge-board', 14)
      if (ridge) add(link(gable, 'end', ridge.element, pxToMm(ridge.dist), side(gable.apex, ridge.at), ridge.at))
    }
  }

  for (const piece of members) {
    const host = model.members.find((member) => member.id === piece.memberId)
    if (!host) continue
    const low = host.z0 <= host.z1
    const foot = low ? host.start : host.end
    const head = low ? host.end : host.start
    const sloping = host.type !== 'ridge-board' && host.type !== 'mauerlat'

    if (sloping) {
      const eave = closestSegment(foot, eaves, 22)
      if (eave) {
        const station = pxToMm(eave.t * eave.length)
        add(link(piece, 'start', eave.element, station, 'along', eave.at))
        const slope = slopes.find((item) => item.sourceIndex === eave.element.sourceIndex)
        if (slope) add(link(piece, 'onSlope', slope, 0, 'along', eave.at))
      }
      const meet = closestMember(head, members, null, 10, piece.id)
      if (meet && meet.element.memberType !== 'mauerlat') {
        add(link(piece, 'end', meet.element, pxToMm(meet.dist), side(head, meet.at), meet.at))
      }
    } else {
      attachEnd(add, piece, 'start', host.start, corners, members)
      attachEnd(add, piece, 'end', host.end, corners, members)
    }

    const corner = nearestCorner(piece, corners)
    if (corner) add(link(piece, 'nearestCorner', corner.element, pxToMm(corner.dist), side(corner.from, corner.element.a), corner.element.a))
    const wall = closestSegment(midpoint(piece.a, piece.b), walls, Infinity)
    if (wall) add(link(piece, 'nearestWall', wall.element, pxToMm(wall.dist), side(midpoint(piece.a, piece.b), wall.at), wall.at))
    const footOnEave = sloping && closestSegment(foot, eaves, 22) != null
    const eaveGap = closestSegment(midpoint(piece.a, piece.b), eaves, Infinity)
    if (eaveGap && eaveGap.dist > 20 && !footOnEave) {
      const mid = midpoint(piece.a, piece.b)
      add(link(piece, 'nearestEave', eaveGap.element, pxToMm(eaveGap.dist), side(mid, eaveGap.at), eaveGap.at))
    }
  }

  return { elements, references }
}

export function referencesOf(graph: ElementGraph, elementId: string): ElementReference[] {
  return graph.references.filter((item) => item.elementId === elementId)
}

export type SideClearance = {
  label: string
  targetId: string
  distanceMm: number
  from: Point
  to: Point
  /** Shifts the dimension line so a wall and its eave can both be read. */
  nudge: Point
}

/** Setbacks on both sides of a ridge and past both ends, to the wall and to the eave. */
export function sideClearances(graph: ElementGraph, elementId: string): SideClearance[] {
  const element = graph.elements.find((item) => item.id === elementId)
  if (!element || element.memberType !== 'ridge-board') return []
  const dx = element.b.x - element.a.x
  const dy = element.b.y - element.a.y
  const len = Math.hypot(dx, dy)
  if (len < 8) return []
  const ux = dx / len
  const uy = dy / len
  const px = -uy
  const py = ux
  const mid = midpoint(element.a, element.b)
  const walls = graph.elements.filter((item) => item.kind === 'wall')
  const eaves = graph.elements.filter((item) => item.kind === 'eave')
  const rows: SideClearance[] = []
  const along = { x: ux * 18, y: uy * 18 }
  const across = { x: px * 18, y: py * 18 }
  pushPair(rows, mid, px, py, walls, eaves, along)
  pushPair(rows, mid, -px, -py, walls, eaves, { x: -along.x, y: -along.y })
  pushPair(rows, element.a, -ux, -uy, walls, eaves, across)
  pushPair(rows, element.b, ux, uy, walls, eaves, { x: -across.x, y: -across.y })
  return rows
}

function pushPair(
  rows: SideClearance[],
  origin: Point,
  dx: number,
  dy: number,
  walls: GraphElement[],
  eaves: GraphElement[],
  nudge: Point,
) {
  const wall = firstHit(origin, dx, dy, walls)
  const eave = firstHit(origin, dx, dy, eaves)
  if (wall) rows.push(clearance('До стены', origin, dx, dy, wall, nudge))
  if (eave) rows.push(clearance('До карниза', origin, dx, dy, eave, { x: 0, y: 0 }))
}

function clearance(
  label: string,
  origin: Point,
  dx: number,
  dy: number,
  hit: { element: GraphElement; t: number },
  nudge: Point,
): SideClearance {
  return {
    label,
    targetId: hit.element.id,
    distanceMm: pxToMm(hit.t),
    from: origin,
    to: { x: origin.x + dx * hit.t, y: origin.y + dy * hit.t },
    nudge,
  }
}

function firstHit(origin: Point, dx: number, dy: number, elements: GraphElement[]) {
  let best: { element: GraphElement; t: number } | null = null
  for (const element of elements) {
    const t = rayOnSegment(origin, dx, dy, element.a, element.b)
    if (t == null || t < 12) continue
    if (!best || t < best.t) best = { element, t }
  }
  return best
}

export type ElementCard = {
  title: string
  rows: Array<{ label: string; value: string }>
}

/** What a click on the drawing should say, in millimetres, from the graph. */
export function elementCard(model: RoofModel, elementId: string): ElementCard | null {
  const graph = elementGraph(model)
  const element = graph.elements.find((item) => item.id === elementId)
  if (!element) return null
  const rows: ElementCard['rows'] = []
  if (element.kind === 'corner') {
    rows.push({ label: 'Угол', value: element.angleDeg == null ? '—' : `${element.angleDeg.toFixed(2)}°` })
    rows.push({ label: 'Точка', value: pointText(element.a, 0) })
  } else if (element.kind === 'member') {
    const host = model.members.find((item) => item.id === element.memberId)
    rows.push({ label: 'Длина', value: formatMm(element.lengthMm) })
    if (host && host.type !== 'ridge-board' && host.type !== 'mauerlat') {
      rows.push({ label: 'Уклон', value: `${host.slopeDeg.toFixed(1)}°` })
    }
    rows.push({ label: 'Начало', value: pointText(element.a, element.z0) })
    rows.push({ label: 'Конец', value: pointText(element.b, element.z1) })
  } else if (element.kind === 'gable') {
    rows.push({ label: 'Основание', value: formatMm(element.lengthMm) })
    rows.push({ label: 'Уклон', value: `${(element.angleDeg ?? model.pitchDeg).toFixed(1)}°` })
    if (element.apex) rows.push({ label: 'Конёк', value: pointText(element.apex, element.z1) })
  } else if (element.kind === 'slope') {
    rows.push({ label: 'Карниз', value: formatMm(element.lengthMm) })
    rows.push({ label: 'Уклон', value: `${model.pitchDeg.toFixed(1)}°` })
  } else {
    rows.push({ label: 'Длина', value: formatMm(element.lengthMm) })
    rows.push({ label: 'Начало', value: pointText(element.a, element.z0) })
    rows.push({ label: 'Конец', value: pointText(element.b, element.z1) })
  }
  for (const ref of referencesOf(graph, element.id)) {
    const target = graph.elements.find((item) => item.id === ref.targetId)
    const name = target?.mark ?? ref.targetId
    if (ref.referenceType === 'onSlope') {
      rows.push({ label: 'Скат', value: name })
      continue
    }
    if (element.memberType === 'ridge-board' && ref.referenceType !== 'start' && ref.referenceType !== 'end') continue
    if (ref.distanceMm < 20 && ref.referenceType !== 'start' && ref.referenceType !== 'end') continue
    const label =
      ref.referenceType === 'start'
        ? 'От'
        : ref.referenceType === 'end'
          ? 'До'
          : ref.referenceType === 'nearestWall'
            ? 'До стены'
            : ref.referenceType === 'nearestEave'
              ? 'До карниза'
              : 'До угла'
    const value = ref.distanceMm < 20 ? name : `${name} · ${formatMm(ref.distanceMm)}`
    rows.push({ label, value })
  }
  for (const side of sideClearances(graph, element.id)) {
    rows.push({ label: side.label, value: `${side.targetId} · ${formatMm(side.distanceMm)}` })
  }
  return { title: cardTitle(element), rows }
}

/** Nearest drawn part under a click. Empty space returns null. */
export function hitGraphElement(model: RoofModel, point: Point, zoom: number): string | null {
  if (!model.ok) return null
  const graph = elementGraph(model)
  const scale = Math.max(0.2, zoom)
  const pointR = 12 / scale
  const lineR = 8 / scale
  let bestCorner: GraphElement | null = null
  let bestCornerD = pointR
  for (const corner of graph.elements) {
    if (corner.kind !== 'corner') continue
    const gap = distance(point, corner.a)
    if (gap <= bestCornerD) {
      bestCorner = corner
      bestCornerD = gap
    }
  }
  if (bestCorner) return bestCorner.id

  const structural = closestLine(graph, point, lineR, (element) =>
    element.memberType === 'ridge-board' || element.memberType === 'hip-rafter' || element.memberType === 'valley-rafter',
  )
  if (structural) return structural.id
  const gable = closestLine(graph, point, lineR, (element) => element.kind === 'gable')
  if (gable) return gable.id
  const outline = closestLine(
    graph,
    point,
    lineR,
    (element) => element.kind === 'wall' || element.kind === 'eave' || element.memberType === 'verge-rafter',
  )
  if (outline?.kind === 'wall' || outline?.memberType === 'verge-rafter') {
    const onGable = graph.elements.find(
      (item) => item.kind === 'gable' && distanceToSegment(point, item.a, item.b) <= lineR,
    )
    if (onGable) return onGable.id
  }
  if (outline) return outline.id

  for (const face of model.faces) {
    if (face.polygon.length < 3 || !pointInPolygon(point, face.polygon)) continue
    return tag('S', face.edgeIndex + 1)
  }
  return null
}

function closestLine(
  graph: ElementGraph,
  point: Point,
  limit: number,
  accept: (element: GraphElement) => boolean,
): GraphElement | null {
  let best: GraphElement | null = null
  let bestDist = limit
  for (const element of graph.elements) {
    if (!accept(element)) continue
    const gap = distanceToSegment(point, element.a, element.b)
    if (gap <= bestDist) {
      best = element
      bestDist = gap
    }
  }
  return best
}

function cardTitle(element: GraphElement): string {
  if (element.kind === 'member' && element.memberType) return `${memberTitle(element.memberType)} ${element.mark}`
  if (element.kind === 'wall') return `Стена ${element.mark}`
  if (element.kind === 'corner') return `Угол ${element.mark}`
  if (element.kind === 'eave') return `Карниз ${element.mark}`
  if (element.kind === 'slope') return `Скат ${element.mark}`
  return `Фронтон ${element.mark}`
}

function pointText(point: Point, z: number): string {
  return `X ${pxToMm(point.x)}   Y ${pxToMm(point.y)}   Z ${pxToMm(z)}`
}

function collect(model: RoofModel): GraphElement[] {
  const out: GraphElement[] = []
  const n = model.walls.length
  for (let i = 0; i < n; i++) {
    const point = model.walls[i]
    const angle = model.analysis.corners.find((corner) => corner.index === i)
    out.push({
      id: tag('C', i + 1),
      mark: tag('C', i + 1),
      kind: 'corner',
      a: point,
      b: point,
      z0: 0,
      z1: 0,
      lengthMm: 0,
      angleDeg: angle?.interiorDeg,
      sourceIndex: i,
    })
  }
  for (let i = 0; i < n; i++) {
    const a = model.walls[i]
    const b = model.walls[(i + 1) % n]
    out.push(segment(tag('W', i + 1), 'wall', a, b, 0, 0, i))
  }
  for (let i = 0; i < model.eave.length; i++) {
    const a = model.eave[i]
    const b = model.eave[(i + 1) % model.eave.length]
    const z = model.wallPlateZM * PX_PER_METER
    out.push(segment(tag('E', i + 1), 'eave', a, b, z, z, i))
  }
  for (let i = 0; i < model.eave.length; i++) {
    const a = model.eave[i]
    const b = model.eave[(i + 1) % model.eave.length]
    const z = model.wallPlateZM * PX_PER_METER
    out.push(segment(tag('S', i + 1), 'slope', a, b, z, z, i))
  }
  for (const index of gableWalls(model)) {
    const a = model.walls[index]
    const b = model.walls[(index + 1) % n]
    const apex = gableApex(model, a, b)
    out.push({
      ...segment(tag('G', out.filter((item) => item.kind === 'gable').length + 1), 'gable', a, b, 0, apex?.z ?? 0, index),
      angleDeg: model.pitchDeg,
      apex: apex ? { x: apex.x, y: apex.y } : undefined,
    })
  }
  const marks = boardMarks(model)
  for (const member of model.members) {
    const named = marks.get(member.id)
    if (!named) continue
    out.push({
      ...segment(member.id, 'member', member.start, member.end, member.z0, member.z1, model.members.indexOf(member)),
      mark: named.mark,
      memberId: member.id,
      memberType: member.type,
      lengthMm: Math.round(member.lengthM * 1000),
    })
  }
  return out
}

function gableWalls(model: RoofModel): number[] {
  if (model.modeUsed !== 'gable') return []
  const found: number[] = []
  const n = model.walls.length
  for (const member of model.members) {
    if (member.type !== 'verge-rafter') continue
    for (let i = 0; i < n; i++) {
      const a = model.walls[i]
      const b = model.walls[(i + 1) % n]
      if (distanceToSegment(member.start, a, b) < 16 && distanceToSegment(member.end, a, b) < 16 && !found.includes(i)) {
        found.push(i)
      }
    }
  }
  return found
}

function gableApex(model: RoofModel, a: Point, b: Point): { x: number; y: number; z: number } | null {
  let best: { x: number; y: number; z: number } | null = null
  const consider = (point: Point, z: number) => {
    if (distanceToSegment(point, a, b) > 14) return
    if (!best || z > best.z) best = { x: point.x, y: point.y, z }
  }
  for (const seg of model.skeleton) {
    consider(seg.a, seg.z0)
    consider(seg.b, seg.z1)
  }
  return best
}

function segment(
  id: string,
  kind: GraphKind,
  a: Point,
  b: Point,
  z0: number,
  z1: number,
  sourceIndex: number,
): GraphElement {
  return {
    id,
    mark: id,
    kind,
    a,
    b,
    z0,
    z1,
    lengthMm: pxToMm(distance(a, b)),
    sourceIndex,
  }
}

function attachEnd(
  add: (ref: ElementReference) => void,
  piece: GraphElement,
  type: 'start' | 'end',
  point: Point,
  corners: GraphElement[],
  members: GraphElement[],
) {
  let best: GraphElement | null = null
  let bestDist = 8
  for (const corner of corners) {
    const gap = distance(point, corner.a)
    if (gap <= bestDist) {
      best = corner
      bestDist = gap
    }
  }
  if (best) {
    add(link(piece, type, best, pxToMm(bestDist), side(point, best.a), best.a))
    return
  }
  const other = closestMember(point, members, null, 10, piece.id)
  if (other) add(link(piece, type, other.element, pxToMm(other.dist), side(point, other.at), other.at))
}

function nearestCorner(piece: GraphElement, corners: GraphElement[]) {
  let best: { element: GraphElement; dist: number; from: Point } | null = null
  for (const end of [piece.a, piece.b]) {
    for (const corner of corners) {
      const dist = distance(end, corner.a)
      if (!best || dist < best.dist) best = { element: corner, dist, from: end }
    }
  }
  return best
}

function closestMember(
  point: Point,
  members: GraphElement[],
  type: TimberType | null,
  limit: number,
  skipId?: string,
) {
  let best: { element: GraphElement; dist: number; at: Point } | null = null
  for (const element of members) {
    if (element.id === skipId) continue
    if (type && element.memberType !== type) continue
    const hit = project(point, element.a, element.b)
    if (hit.dist > limit) continue
    if (!best || hit.dist < best.dist) best = { element, dist: hit.dist, at: hit.at }
  }
  return best
}

function closestSegment(point: Point, elements: GraphElement[], limit: number) {
  let best: { element: GraphElement; dist: number; at: Point; t: number; length: number } | null = null
  for (const element of elements) {
    const hit = project(point, element.a, element.b)
    if (hit.dist > limit) continue
    if (!best || hit.dist < best.dist) best = { element, ...hit }
  }
  return best
}

function link(
  element: GraphElement,
  referenceType: ReferenceType,
  target: GraphElement,
  distanceMm: number,
  direction: PlanSide,
  at: Point,
): ElementReference {
  return {
    elementId: element.id,
    referenceType,
    targetId: target.id,
    distanceMm,
    direction,
    at,
  }
}

function tag(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(2, '0')}`
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function side(from: Point, to: Point): PlanSide {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return 'along'
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'down' : 'up'
}

function project(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-8) {
    return { at: { x: a.x, y: a.y }, dist: distance(point, a), t: 0, length: 0 }
  }
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2))
  const at = { x: a.x + dx * t, y: a.y + dy * t }
  return { at, dist: distance(point, at), t, length: Math.sqrt(len2) }
}
