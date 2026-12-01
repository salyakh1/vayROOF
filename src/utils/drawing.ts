import type { BeamSegment, Point } from '../types'
import { PX_PER_METER } from '../types'
import { distance, distanceToSegment, pointInPolygon } from './geometry'
import { memberTitle, type RoofModel, type TimberMember, type TimberType } from './roof'

/** Same stack the 3D model uses, in meters. */
export const DRAW_WALL_H = 2.7
export const DRAW_PLATE_H = 0.15
export const DRAW_BEAM_H = 0.2

export type DrawingSheet = 'walls' | 'plan' | 'rafters' | 'section' | 'spec' | 'materials'

export type RidgeRow = {
  n: number
  index: number
  lengthM: number
  heightM: number
}

export type ScheduleRow = {
  mark: string
  title: string
  section: string
  lengthCm: number
  qty: number
  slope: string
  note: string
  ids: string[]
}

/** Centimetre precision. Short sizes stay in centimetres, longer ones in metres. */
export function formatDim(meters: number): string {
  const cm = Math.round(meters * 100)
  if (Math.abs(cm) < 100) return `${cm} см`
  const text = (cm / 100).toFixed(2).replace('.', ',')
  return `${text} м`
}

/** Horizontal run, always metres with two decimals: 3,40 м. */
export function formatRun(meters: number): string {
  const cm = Math.round(Math.abs(meters) * 100)
  const text = (cm / 100).toFixed(2).replace('.', ',')
  return `${meters < 0 ? '-' : ''}${text} м`
}

/** Shared with the roof-plan sheet so dimension text and its clearance box match. */
export const WALL_DIM_GAP = 74
export const OVERHANG_T = 0.72
export const RIDGE_DIM_GAP = 26
export const SLOPE_INSET = 28
export const RIDGE_TAG_LIFT = 14

export function formatDeg(deg: number): string {
  const rounded = Math.round(deg * 10) / 10
  return Number.isInteger(rounded) ? `${rounded.toFixed(0)}°` : `${rounded.toFixed(1)}°`
}

export type SectionMm = { thicknessMm: number; widthMm: number }

export type MaterialSections = {
  mauerlat: SectionMm
  beam: SectionMm
  ridge: SectionMm
  hip: SectionMm
  valley: SectionMm
  common: SectionMm
  jack: SectionMm
  verge: SectionMm
  fascia: SectionMm
  batten: SectionMm
}

export type SectionKey = keyof MaterialSections

export function defaultSections(): MaterialSections {
  return {
    mauerlat: { thicknessMm: 150, widthMm: 150 },
    beam: { thicknessMm: 50, widthMm: 200 },
    ridge: { thicknessMm: 50, widthMm: 150 },
    hip: { thicknessMm: 50, widthMm: 150 },
    valley: { thicknessMm: 60, widthMm: 200 },
    common: { thicknessMm: 50, widthMm: 160 },
    jack: { thicknessMm: 50, widthMm: 150 },
    verge: { thicknessMm: 50, widthMm: 160 },
    fascia: { thicknessMm: 25, widthMm: 150 },
    batten: { thicknessMm: 25, widthMm: 100 },
  }
}

export function formatSection(size: SectionMm): string {
  return `${Math.round(size.thicknessMm)}×${Math.round(size.widthMm)}`
}

export function sectionKeyFor(type: TimberType): SectionKey {
  if (type === 'mauerlat') return 'mauerlat'
  if (type === 'ridge-board') return 'ridge'
  if (type === 'hip-rafter') return 'hip'
  if (type === 'valley-rafter') return 'valley'
  if (type === 'common-rafter') return 'common'
  if (type === 'jack-rafter') return 'jack'
  return 'verge'
}

export function sectionLabel(type: TimberType, sections: MaterialSections = defaultSections()): string {
  return formatSection(sections[sectionKeyFor(type)])
}

export type RoofSlope = {
  n: number
  edge: number
  pitchDeg: number
}

/** One slope per eave edge, numbered in wall order. */
export function numberedSlopes(model: RoofModel): RoofSlope[] {
  if (!model.ok || model.eave.length < 3) return []
  return model.eave.map((_, edge) => ({
    n: edge + 1,
    edge,
    pitchDeg: facePitchDeg(model, edge),
  }))
}

export function numberedRidges(model: RoofModel): RidgeRow[] {
  let n = 0
  const rows: RidgeRow[] = []
  model.skeleton.forEach((seg, index) => {
    if (seg.kind !== 'ridge') return
    if (distance(seg.a, seg.b) < 8) return
    n += 1
    rows.push({
      n,
      index,
      lengthM: seg.lengthM,
      heightM: (seg.z0 + seg.z1) / 2 / PX_PER_METER,
    })
  })
  return rows
}

export function outwardNormal(poly: Point[], index: number): Point {
  const a = poly[index]
  const b = poly[(index + 1) % poly.length]
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) || 1
  const left = { x: -dy / len, y: dx / len }
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const probe = { x: mid.x + left.x * 6, y: mid.y + left.y * 6 }
  return pointInPolygon(probe, poly) ? { x: -left.x, y: -left.y } : left
}

/** Distance from the wall face to the eave, meters. Same edge order as the model. */
export function wallOverhangM(model: RoofModel, index: number): number {
  const n = model.walls.length
  if (n < 3 || model.eave.length !== n) return 0
  const a = model.walls[index]
  const b = model.walls[(index + 1) % n]
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const ea = model.eave[index]
  const eb = model.eave[(index + 1) % n]
  return distanceToSegment(mid, ea, eb) / PX_PER_METER
}

export type RidgeSetback = {
  edge: number
  a: Point
  b: Point
  meters: number
  ridgeN: number
}

/**
 * Perpendicular distance from the outer eave to the ridge.
 * R = height / tan(pitch). The line is the ray that actually meets a ridge.
 */
export function ridgeSetbacks(model: RoofModel): RidgeSetback[] {
  if (!model.ok || model.eave.length < 3) return []
  const ridges = numberedRidges(model)
  const rows: RidgeSetback[] = []
  const n = model.eave.length
  for (let edge = 0; edge < n; edge++) {
    const ea = model.eave[edge]
    const eb = model.eave[(edge + 1) % n]
    const out = outwardNormal(model.eave, edge)
    const dx = -out.x
    const dy = -out.y
    const best = nearestRidge(model, ridges, ea, eb, dx, dy)
    if (best == null) continue
    const meters = best.t / PX_PER_METER
    if (meters < 0.2) continue
    rows.push({
      edge,
      a: best.origin,
      b: { x: best.origin.x + dx * best.t, y: best.origin.y + dy * best.t },
      meters,
      ridgeN: best.ridgeN,
    })
  }
  return rows
}

function nearestRidge(
  model: RoofModel,
  ridges: RidgeRow[],
  ea: Point,
  eb: Point,
  dx: number,
  dy: number,
): { t: number; origin: Point; ridgeN: number } | null {
  let best: { t: number; origin: Point; ridgeN: number } | null = null
  for (const station of [0.32, 0.68, 0.5]) {
    const origin = {
      x: ea.x + (eb.x - ea.x) * station,
      y: ea.y + (eb.y - ea.y) * station,
    }
    for (const ridge of ridges) {
      const seg = model.skeleton[ridge.index]
      const hits = [
        rayMeet(origin, dx, dy, seg.a, seg.b),
        pointOnRay(origin, dx, dy, seg.a),
        pointOnRay(origin, dx, dy, seg.b),
      ]
      for (const t of hits) {
        if (t == null || t < 10) continue
        if (best == null || t < best.t) best = { t, origin, ridgeN: ridge.n }
      }
    }
    if (best != null) return best
  }
  return null
}

function pointOnRay(origin: Point, dx: number, dy: number, point: Point): number | null {
  const vx = point.x - origin.x
  const vy = point.y - origin.y
  const t = vx * dx + vy * dy
  const side = Math.abs(vx * dy - vy * dx)
  if (t < 10 || side > 6) return null
  return t
}

function rayMeet(origin: Point, dx: number, dy: number, a: Point, b: Point): number | null {
  const sx = b.x - a.x
  const sy = b.y - a.y
  const den = dx * sy - dy * sx
  if (Math.abs(den) < 1e-6) return null
  const qpx = a.x - origin.x
  const qpy = a.y - origin.y
  const t = (qpx * sy - qpy * sx) / den
  const u = (qpx * dy - qpy * dx) / den
  if (u < -0.04 || u > 1.04) return null
  return t
}

export function facePitchDeg(model: RoofModel, edgeIndex: number): number {
  const n = model.eave.length
  if (n < 3) return model.pitchDeg
  const a = model.eave[edgeIndex]
  const b = model.eave[(edgeIndex + 1) % n]
  const slopes: number[] = []
  for (const member of model.members) {
    if (member.type !== 'common-rafter' && member.type !== 'jack-rafter') continue
    const foot = member.z0 <= member.z1 ? member.start : member.end
    if (distanceToSegment(foot, a, b) <= 22) slopes.push(member.slopeDeg)
  }
  if (slopes.length === 0) return model.pitchDeg
  return slopes.reduce((sum, value) => sum + value, 0) / slopes.length
}

const MARK: Record<TimberType, string> = {
  'ridge-board': 'К',
  'hip-rafter': 'Х',
  'valley-rafter': 'Е',
  'common-rafter': 'С',
  'jack-rafter': 'Н',
  'verge-rafter': 'В',
  mauerlat: 'М',
}

function groupKey(member: TimberMember): string {
  const cm = Math.round(member.lengthM * 100)
  const slope = Math.round(member.slopeDeg * 10)
  return `${member.type}|${cm}|${slope}`
}

export function buildSchedule(
  model: RoofModel,
  beams: BeamSegment[],
  sections: MaterialSections = defaultSections(),
): {
  rows: ScheduleRow[]
  markById: Map<string, string>
} {
  const order: TimberType[] = [
    'ridge-board',
    'hip-rafter',
    'valley-rafter',
    'common-rafter',
    'jack-rafter',
    'verge-rafter',
    'mauerlat',
  ]
  const buckets = new Map<string, TimberMember[]>()
  for (const member of model.members) {
    if (member.lengthM < 0.05) continue
    const key = groupKey(member)
    const list = buckets.get(key)
    if (list) list.push(member)
    else buckets.set(key, [member])
  }
  const rows: ScheduleRow[] = []
  const markById = new Map<string, string>()
  const counts: Record<string, number> = {}
  const ridges = numberedRidges(model)
  for (const type of order) {
    const keys = [...buckets.keys()].filter((key) => key.startsWith(`${type}|`))
    keys.sort()
    for (const key of keys) {
      const members = buckets.get(key) ?? []
      counts[MARK[type]] = (counts[MARK[type]] ?? 0) + 1
      const mark = `${MARK[type]}${counts[MARK[type]]}`
      const sample = members[0]
      let note = ''
      if (type === 'ridge-board') {
        const hit = ridges.find((row) =>
          members.some(
            (member) =>
              distanceToSegment(member.start, model.skeleton[row.index].a, model.skeleton[row.index].b) <=
                10 &&
              distanceToSegment(member.end, model.skeleton[row.index].a, model.skeleton[row.index].b) <=
                10,
          ),
        )
        if (hit) note = `конёк ${hit.n}`
      }
      if (type === 'jack-rafter') {
        const onValley = model.skeleton.some(
          (seg) => seg.kind === 'valley' && distanceToSegment(sample.start, seg.a, seg.b) <= 8,
        )
        if (onValley) note = 'низ на ендове, верх на коньке'
      }
      for (const member of members) markById.set(member.id, mark)
      rows.push({
        mark,
        title: memberTitle(type),
        section: sectionLabel(type, sections),
        lengthCm: Math.round(sample.lengthM * 100),
        qty: members.length,
        slope: sample.slopeDeg < 0.5 ? '—' : formatDeg(sample.slopeDeg),
        note,
        ids: members.map((member) => member.id),
      })
    }
  }
  const beamBuckets = new Map<number, BeamSegment[]>()
  for (const beam of beams) {
    const cm = Math.round(beam.lengthM * 100)
    const list = beamBuckets.get(cm)
    if (list) list.push(beam)
    else beamBuckets.set(cm, [beam])
  }
  let beamNo = 0
  for (const cm of [...beamBuckets.keys()].sort((a, b) => b - a)) {
    beamNo += 1
    const list = beamBuckets.get(cm) ?? []
    rows.push({
      mark: `Б${beamNo}`,
      title: 'Напольная балка',
      section: formatSection(sections.beam),
      lengthCm: cm,
      qty: list.length,
      slope: '—',
      note: 'выступ за стены',
      ids: [],
    })
  }
  const fasciaBuckets = new Map<number, number>()
  for (const lengthM of edgeLengthsM(model.eave)) {
    const cm = Math.round(lengthM * 100)
    fasciaBuckets.set(cm, (fasciaBuckets.get(cm) ?? 0) + 1)
  }
  let fasciaNo = 0
  for (const cm of [...fasciaBuckets.keys()].sort((a, b) => b - a)) {
    fasciaNo += 1
    const qty = fasciaBuckets.get(cm) ?? 0
    rows.push({
      mark: `Л${fasciaNo}`,
      title: 'Лобовая доска',
      section: formatSection(sections.fascia),
      lengthCm: cm,
      qty,
      slope: '—',
      note: 'по карнизу',
      ids: [],
    })
  }
  return { rows, markById }
}

export function edgeLengthsM(poly: Point[]): number[] {
  const lengths: number[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const length = distance(a, b) / PX_PER_METER
    if (length >= 0.05) lengths.push(length)
  }
  return lengths
}

export type RidgeSection = {
  n: number
  lengthM: number
  heightM: number
  slopeDeg: number
  rafterM: number
  runM: number
}

export function ridgeSection(model: RoofModel, index: number): RidgeSection | null {
  const seg = model.skeleton[index]
  if (!seg || seg.kind !== 'ridge' || distance(seg.a, seg.b) < 8) return null
  const ridges = numberedRidges(model)
  const row = ridges.find((item) => item.index === index)
  let sample: TimberMember | null = null
  for (const member of model.members) {
    if (member.type !== 'common-rafter' && member.type !== 'jack-rafter') continue
    const head = member.z0 >= member.z1 ? member.start : member.end
    if (distanceToSegment(head, seg.a, seg.b) > 14) continue
    if (!sample || member.lengthM > sample.lengthM) sample = member
  }
  return {
    n: row?.n ?? 0,
    lengthM: seg.lengthM,
    heightM: (seg.z0 + seg.z1) / 2 / PX_PER_METER,
    slopeDeg: sample?.slopeDeg ?? model.pitchDeg,
    rafterM: sample?.lengthM ?? 0,
    runM: sample ? distance(sample.start, sample.end) / PX_PER_METER : 0,
  }
}

export type RidgeTouch = { n: number; end: 1 | 2 }

export type PlanNode = {
  n: number
  x: number
  y: number
  heightM: number
  fromEaveM: number
  eaveFoot: Point
  eaveIndex: number
  crossM: number
  crossFoot: Point
  crossIndex: number
  fromWallM: number
  wallFoot: Point
  wallIndex: number
  wallOnEave: boolean
  ridges: RidgeTouch[]
  kinds: Array<'ridge' | 'hip' | 'valley'>
  designation: string
}

export type PlanLink = {
  index: number
  kind: 'ridge' | 'hip' | 'valley'
  a: Point
  b: Point
  planM: number
  boardM: number
  slopeDeg: number
  ridgeN: number | null
  nodeA: number | null
  nodeB: number | null
}

export type PlanBox = { x: number; y: number; w: number; h: number }

export type PlanNote = {
  n: number
  lines: string[]
  x: number
  y: number
  w: number
  h: number
}

export type PlanTie = {
  n: number
  role: 'eave' | 'cross' | 'wall'
  a: Point
  b: Point
  text: string
  x: number
  y: number
  angle: number
  tick: Point | null
}

export type PlanLinkDim = {
  index: number
  a: Point
  b: Point
  offset: Point
  text: string
}

export type PlanGraphics = {
  nodes: PlanNode[]
  links: PlanLink[]
  notes: PlanNote[]
  ties: PlanTie[]
  linkDims: PlanLinkDim[]
}

export type PlanHit =
  | { kind: 'node'; n: number }
  | { kind: 'link'; index: number }
  | { kind: 'slope'; n: number }

export type PlanInfo = {
  title: string
  rows: Array<{ label: string; value: string }>
}

type FrameKind = 'ridge' | 'hip' | 'valley'
type EdgeHit = { index: number; dist: number; foot: Point; nx: number; ny: number }
type Cluster = {
  x: number
  y: number
  z: number
  count: number
  kinds: Set<FrameKind>
}

/** Key points of the roof plan: ridge ends, valleys and other interior joints. */
export function planGraphics(model: RoofModel, zoom: number): PlanGraphics {
  const scale = Math.max(0.2, zoom)
  const nodes = collectPlanNodes(model)
  const links = collectPlanLinks(model, nodes)
  if (!model.ok || nodes.length === 0) {
    return { nodes, links, notes: [], ties: [], linkDims: [] }
  }
  const obstacles = collectObstacles(model, scale)
  const center = centroidOf(model.walls)
  const linkDims = collectLinkDims(links, center, obstacles, scale)
  const ties = collectTies(nodes, obstacles, scale)
  const notes = collectNotes(nodes, model, center, obstacles, scale)
  return { nodes, links, notes, ties, linkDims }
}

export function hitPlan(graphics: PlanGraphics, point: Point, zoom: number): PlanHit | null {
  const scale = Math.max(0.2, zoom)
  let bestNode: PlanNode | null = null
  let bestD = 14 / scale
  for (const node of graphics.nodes) {
    const gap = Math.hypot(point.x - node.x, point.y - node.y)
    if (gap <= bestD) {
      bestD = gap
      bestNode = node
    }
  }
  if (bestNode) return { kind: 'node', n: bestNode.n }
  let bestLink: PlanLink | null = null
  let bestLinkD = 10 / scale
  for (const link of graphics.links) {
    const gap = distanceToSegment(point, link.a, link.b)
    if (gap <= bestLinkD) {
      bestLinkD = gap
      bestLink = link
    }
  }
  return bestLink ? { kind: 'link', index: bestLink.index } : null
}

export function slopeAnchor(model: RoofModel, edge: number): Point {
  const n = model.eave.length
  const a = model.eave[edge]
  const b = model.eave[(edge + 1) % n]
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const inward = outwardNormal(model.eave, edge)
  return { x: mid.x - inward.x * 48, y: mid.y - inward.y * 48 }
}

export function hitSlope(model: RoofModel, point: Point, zoom: number): number | null {
  const scale = Math.max(0.2, zoom)
  const radius = 16 / scale
  for (const slope of numberedSlopes(model)) {
    const at = slopeAnchor(model, slope.edge)
    if (Math.hypot(point.x - at.x, point.y - at.y) <= radius) return slope.n
  }
  return null
}

export function describePlanHit(graphics: PlanGraphics, hit: PlanHit, model?: RoofModel): PlanInfo | null {
  if (hit.kind === 'slope') {
    const slope = (model ? numberedSlopes(model) : []).find((item) => item.n === hit.n)
    if (!slope) return { title: `Скат ${hit.n}`, rows: [] }
    return {
      title: `Скат ${slope.n}`,
      rows: [
        { label: 'Уклон', value: formatDeg(slope.pitchDeg) },
        { label: 'Стена', value: String(slope.edge + 1) },
      ],
    }
  }
  if (hit.kind === 'node') return describeNode(graphics, hit.n)
  return describeLink(graphics, hit.index)
}

function describeNode(graphics: PlanGraphics, n: number): PlanInfo | null {
  const node = graphics.nodes.find((item) => item.n === n)
  if (!node) return null
  const rows: PlanInfo['rows'] = []
  if (node.ridges.length > 0) {
    rows.push({
      label: 'Конёк',
      value: node.ridges.map((ridge) => `К${ridge.n}, конец ${ridge.end}`).join(' · '),
    })
  }
  rows.push(
    { label: 'Высота от балки', value: formatDim(node.heightM) },
    { label: 'От свеса', value: formatRun(node.fromEaveM) },
    { label: 'От стены', value: formatRun(node.fromWallM) },
  )
  if (node.crossIndex >= 0) {
    rows.push({ label: 'Вторая грань свеса', value: formatRun(node.crossM) })
  }
  if (node.kinds.length > 0) {
    rows.push({ label: 'Сходятся', value: node.kinds.map(kindWord).join(', ') })
  }
  const seen = new Set<string>()
  for (const link of graphics.links) {
    const touchA = link.nodeA === node.n
    const touchB = link.nodeB === node.n
    if (!touchA && !touchB) continue
    const otherN = touchA ? link.nodeB : link.nodeA
    const other = graphics.nodes.find((item) => item.n === otherN)
    const name = other ? other.designation : 'карниз'
    const key = `${name}|${Math.round(link.planM * 100)}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ label: `До ${name}`, value: `${formatDim(link.planM)} по плану` })
  }
  return { title: node.designation, rows }
}

function describeLink(graphics: PlanGraphics, index: number): PlanInfo | null {
  const link = graphics.links.find((item) => item.index === index)
  if (!link) return null
  const endName = (n: number | null) =>
    graphics.nodes.find((node) => node.n === n)?.designation ?? 'карниз'
  const title =
    link.kind === 'ridge'
      ? `Конёк К${link.ridgeN ?? ''}`.trim()
      : link.kind === 'hip'
        ? 'Накосное стропило'
        : 'Ендовное стропило'
  return {
    title,
    rows: [
      { label: 'Длина доски', value: formatDim(link.boardM) },
      { label: 'По плану', value: formatDim(link.planM) },
      { label: 'Уклон', value: link.slopeDeg < 0.5 ? '—' : formatDeg(link.slopeDeg) },
      { label: 'От', value: endName(link.nodeA) },
      { label: 'До', value: endName(link.nodeB) },
    ],
  }
}

function kindWord(kind: FrameKind): string {
  if (kind === 'ridge') return 'конёк'
  if (kind === 'hip') return 'накосное'
  return 'ендова'
}

function collectPlanNodes(model: RoofModel): PlanNode[] {
  if (!model.ok) return []
  const clusters: Cluster[] = []
  for (const seg of model.skeleton) {
    if (seg.kind === 'verge' || distance(seg.a, seg.b) < 2) continue
    pushEnd(clusters, seg.a, seg.z0, seg.kind)
    pushEnd(clusters, seg.b, seg.z1, seg.kind)
  }
  const kept = clusters.filter((cluster) => {
    const nearEave = model.eave.length >= 3 && ringDistance(cluster, model.eave) < 16
    return !(nearEave && !cluster.kinds.has('ridge'))
  })
  kept.sort((a, b) => a.y - b.y || a.x - b.x)
  const ridges = numberedRidges(model)
  return kept.map((cluster, index) => nodeFromCluster(model, cluster, index + 1, ridges))
}

function pushEnd(clusters: Cluster[], point: Point, z: number, kind: FrameKind) {
  const hit = clusters.find((cluster) => Math.hypot(cluster.x - point.x, cluster.y - point.y) < 8)
  if (!hit) {
    clusters.push({ x: point.x, y: point.y, z, count: 1, kinds: new Set([kind]) })
    return
  }
  hit.x = (hit.x * hit.count + point.x) / (hit.count + 1)
  hit.y = (hit.y * hit.count + point.y) / (hit.count + 1)
  hit.z = (hit.z * hit.count + z) / (hit.count + 1)
  hit.count += 1
  hit.kinds.add(kind)
}

function nodeFromCluster(
  model: RoofModel,
  cluster: Cluster,
  n: number,
  ridges: RidgeRow[],
): PlanNode {
  const eaveHits = projectHits(cluster, model.eave)
  const wallHits = projectHits(cluster, model.walls)
  const eave = eaveHits[0]
  const cross = eave ? pickCross(eaveHits, eave) : undefined
  const wall = wallHits[0]
  const fromEaveM = eave ? eave.dist / PX_PER_METER : 0
  const fromWallM = wall ? wall.dist / PX_PER_METER : 0
  const touches: RidgeTouch[] = []
  for (const row of ridges) {
    const seg = model.skeleton[row.index]
    const da = Math.hypot(cluster.x - seg.a.x, cluster.y - seg.a.y)
    const db = Math.hypot(cluster.x - seg.b.x, cluster.y - seg.b.y)
    if (da < 12 && da <= db) touches.push({ n: row.n, end: 1 })
    else if (db < 12) touches.push({ n: row.n, end: 2 })
  }
  touches.sort((a, b) => a.n - b.n || a.end - b.end)
  return {
    n,
    x: cluster.x,
    y: cluster.y,
    heightM: cluster.z / PX_PER_METER,
    fromEaveM,
    eaveFoot: eave?.foot ?? { x: cluster.x, y: cluster.y },
    eaveIndex: eave?.index ?? -1,
    crossM: cross ? cross.dist / PX_PER_METER : 0,
    crossFoot: cross?.foot ?? { x: cluster.x, y: cluster.y },
    crossIndex: cross?.index ?? -1,
    fromWallM,
    wallFoot: wall?.foot ?? { x: cluster.x, y: cluster.y },
    wallIndex: wall?.index ?? -1,
    wallOnEave: !!(eave && wall && distanceToSegment(wall.foot, cluster, eave.foot) <= 10),
    ridges: touches,
    kinds: [...cluster.kinds],
    designation: touches.length ? touches.map((touch) => `К${touch.n}.${touch.end}`).join('·') : `У${n}`,
  }
}

function collectPlanLinks(model: RoofModel, nodes: PlanNode[]): PlanLink[] {
  const ridgeNo = new Map(numberedRidges(model).map((row) => [row.index, row.n]))
  const links: PlanLink[] = []
  model.skeleton.forEach((seg, index) => {
    if (seg.kind === 'verge' || distance(seg.a, seg.b) < 8) return
    const planPx = distance(seg.a, seg.b)
    const nodeA = nodes.find((node) => Math.hypot(node.x - seg.a.x, node.y - seg.a.y) < 12)
    const nodeB = nodes.find((node) => Math.hypot(node.x - seg.b.x, node.y - seg.b.y) < 12)
    links.push({
      index,
      kind: seg.kind,
      a: seg.a,
      b: seg.b,
      planM: planPx / PX_PER_METER,
      boardM: seg.lengthM,
      slopeDeg: (Math.atan2(Math.abs(seg.z1 - seg.z0), planPx) * 180) / Math.PI,
      ridgeN: seg.kind === 'ridge' ? (ridgeNo.get(index) ?? null) : null,
      nodeA: nodeA?.n ?? null,
      nodeB: nodeB?.n ?? null,
    })
  })
  return links
}

function noteLines(node: PlanNode): string[] {
  const lines = [
    node.designation,
    `h ${formatDim(node.heightM)}`,
    `от свеса: ${formatRun(node.fromEaveM)}`,
  ]
  if (Math.abs(node.fromWallM - node.fromEaveM) >= 0.03) {
    lines.push(`от стены: ${formatRun(node.fromWallM)}`)
  }
  return lines
}

function collectNotes(
  nodes: PlanNode[],
  model: RoofModel,
  center: Point,
  obstacles: PlanBox[],
  zoom: number,
): PlanNote[] {
  const notes: PlanNote[] = []
  for (const node of nodes) {
    const lines = noteLines(node)
    const size = noteSize(lines, zoom)
    const note = searchNote(node, lines, size, center, model, obstacles)
    obstacles.push({ x: note.x, y: note.y, w: note.w, h: note.h })
    notes.push(note)
  }
  return notes
}

function searchNote(
  node: PlanNode,
  lines: string[],
  size: { w: number; h: number },
  center: Point,
  model: RoofModel,
  obstacles: PlanBox[],
): PlanNote {
  const base = Math.atan2(node.y - center.y, node.x - center.x)
  const clear = Math.hypot(size.w, size.h) * 0.5 + 22
  let best: PlanNote = {
    n: node.n,
    lines,
    x: node.x + Math.cos(base) * clear,
    y: node.y + Math.sin(base) * clear,
    w: size.w,
    h: size.h,
  }
  let bestScore = Infinity
  for (const extra of [4, 36, 72, 112, 156]) {
    for (let k = 0; k < 16; k++) {
      const turn = k === 0 ? 0 : Math.ceil(k / 2) * (Math.PI / 8) * (k % 2 === 0 ? 1 : -1)
      const ang = base + turn
      const radius = clear + extra
      const x = node.x + Math.cos(ang) * radius
      const y = node.y + Math.sin(ang) * radius
      const box = { x, y, w: size.w, h: size.h }
      const score =
        overlapScore(inflate(box, 8), obstacles) +
        (coversLines(box, model) ? 800 : 0) +
        extra * 0.02
      if (score < bestScore) {
        bestScore = score
        best = { n: node.n, lines, x, y, w: size.w, h: size.h }
      }
      if (score < 0.3) return best
    }
  }
  return best
}

function collectTies(nodes: PlanNode[], obstacles: PlanBox[], zoom: number): PlanTie[] {
  const ties: PlanTie[] = []
  const seen = new Set<string>()
  const add = (
    node: PlanNode,
    role: PlanTie['role'],
    foot: Point,
    index: number,
    meters: number,
    tick: Point | null,
  ) => {
    if (index < 0 || Math.hypot(node.x - foot.x, node.y - foot.y) < 18) return
    const key = `${role}:${index}:${Math.round(meters * 50)}`
    if (seen.has(key)) return
    const placed = placeAlong(node, foot, formatRun(meters), obstacles, zoom)
    if (!placed) return
    seen.add(key)
    obstacles.push(placed.box)
    ties.push({
      n: node.n,
      role,
      a: { x: node.x, y: node.y },
      b: foot,
      text: formatRun(meters),
      x: placed.x,
      y: placed.y,
      angle: placed.angle,
      tick,
    })
  }
  for (const node of nodes) {
    add(node, 'eave', node.eaveFoot, node.eaveIndex, node.fromEaveM, node.wallOnEave ? node.wallFoot : null)
    add(node, 'cross', node.crossFoot, node.crossIndex, node.crossM, null)
    if (!node.wallOnEave && Math.abs(node.fromWallM - node.fromEaveM) >= 0.03) {
      add(node, 'wall', node.wallFoot, node.wallIndex, node.fromWallM, null)
    }
  }
  return ties
}

function collectLinkDims(
  links: PlanLink[],
  center: Point,
  obstacles: PlanBox[],
  zoom: number,
): PlanLinkDim[] {
  const dims: PlanLinkDim[] = []
  for (const link of links) {
    if (link.planM < 0.2) continue
    if (link.kind === 'ridge' && Math.abs(link.planM - link.boardM) <= 0.02) continue
    const dx = link.b.x - link.a.x
    const dy = link.b.y - link.a.y
    const len = Math.hypot(dx, dy) || 1
    const left = { x: -dy / len, y: dx / len }
    const mid = { x: (link.a.x + link.b.x) / 2, y: (link.a.y + link.b.y) / 2 }
    const inward = left.x * (center.x - mid.x) + left.y * (center.y - mid.y) >= 0 ? 1 : -1
    const text = formatDim(link.planM)
    let offset = { x: left.x * 20 * inward, y: left.y * 20 * inward }
    let box = dimBox(link.a, link.b, offset, text, zoom)
    const flipped = { x: -offset.x, y: -offset.y }
    const flippedBox = dimBox(link.a, link.b, flipped, text, zoom)
    if (overlapScore(box, obstacles) > overlapScore(flippedBox, obstacles)) {
      offset = flipped
      box = flippedBox
    }
    obstacles.push(box)
    dims.push({ index: link.index, a: link.a, b: link.b, offset, text })
  }
  return dims
}

function collectObstacles(model: RoofModel, zoom: number): PlanBox[] {
  const boxes: PlanBox[] = []
  const poly = model.walls
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const normal = outwardNormal(poly, i)
    const text = formatDim(distance(a, b) / PX_PER_METER)
    boxes.push(
      rotatedAabb(
        (a.x + b.x) / 2 + normal.x * WALL_DIM_GAP,
        (a.y + b.y) / 2 + normal.y * WALL_DIM_GAP,
        textWidth(text, zoom),
        20 / zoom,
        Math.atan2(b.y - a.y, b.x - a.x),
      ),
    )
  }
  if (model.eave.length === poly.length) {
    for (let i = 0; i < poly.length; i++) {
      const meters = wallOverhangM(model, i)
      const a = poly[i]
      const b = poly[(i + 1) % poly.length]
      const normal = outwardNormal(poly, i)
      const mid = {
        x: a.x + (b.x - a.x) * OVERHANG_T,
        y: a.y + (b.y - a.y) * OVERHANG_T,
      }
      const outer = {
        x: mid.x + normal.x * meters * PX_PER_METER,
        y: mid.y + normal.y * meters * PX_PER_METER,
      }
      const text = `свес ${formatDim(meters)}`
      boxes.push(
        rotatedAabb(
          (mid.x + outer.x) / 2,
          (mid.y + outer.y) / 2,
          textWidth(text, zoom),
          20 / zoom,
          Math.atan2(outer.y - mid.y, outer.x - mid.x),
        ),
      )
    }
  }
  for (const row of numberedRidges(model)) {
    const seg = model.skeleton[row.index]
    const dx = seg.b.x - seg.a.x
    const dy = seg.b.y - seg.a.y
    const len = Math.hypot(dx, dy) || 1
    const text = formatDim(row.lengthM)
    boxes.push(
      rotatedAabb(
        (seg.a.x + seg.b.x) / 2 + (-dy / len) * RIDGE_DIM_GAP,
        (seg.a.y + seg.b.y) / 2 + (dx / len) * RIDGE_DIM_GAP,
        textWidth(text, zoom),
        20 / zoom,
        Math.atan2(dy, dx),
      ),
    )
    boxes.push({
      x: (seg.a.x + seg.b.x) / 2,
      y: (seg.a.y + seg.b.y) / 2 - RIDGE_TAG_LIFT / zoom,
      w: textWidth(`К${row.n}`, zoom),
      h: 18 / zoom,
    })
  }
  for (let i = 0; i < model.eave.length; i++) {
    const a = model.eave[i]
    const b = model.eave[(i + 1) % model.eave.length]
    const inward = outwardNormal(model.eave, i)
    const text = formatDeg(facePitchDeg(model, i))
    boxes.push({
      x: (a.x + b.x) / 2 - inward.x * SLOPE_INSET,
      y: (a.y + b.y) / 2 - inward.y * SLOPE_INSET,
      w: textWidth(text, zoom),
      h: 18 / zoom,
    })
  }
  return boxes
}

function placeAlong(
  node: Point,
  foot: Point,
  text: string,
  obstacles: PlanBox[],
  zoom: number,
): { x: number; y: number; angle: number; box: PlanBox } | null {
  const dx = foot.x - node.x
  const dy = foot.y - node.y
  const len = Math.hypot(dx, dy) || 1
  const px = -dy / len
  const py = dx / len
  const angle = Math.atan2(dy, dx)
  let best: { x: number; y: number; angle: number; box: PlanBox; score: number } | null = null
  for (const t of [0.42, 0.62, 0.28, 0.78]) {
    for (const sign of [1, -1]) {
      const x = node.x + dx * t + px * (14 / zoom) * sign
      const y = node.y + dy * t + py * (14 / zoom) * sign
      const box = rotatedAabb(x, y, textWidth(text, zoom), 16 / zoom, angle)
      const score = overlapScore(box, obstacles)
      if (!best || score < best.score) best = { x, y, angle, box, score }
      if (score === 0) return best
    }
  }
  return best
}

function projectHits(point: Point, poly: Point[]): EdgeHit[] {
  const hits: EdgeHit[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    if (lenSq < 1e-6) continue
    let t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq
    t = Math.max(0, Math.min(1, t))
    const foot = { x: a.x + dx * t, y: a.y + dy * t }
    const dist = Math.hypot(point.x - foot.x, point.y - foot.y)
    hits.push({
      index: i,
      dist,
      foot,
      nx: (foot.x - point.x) / (dist || 1),
      ny: (foot.y - point.y) / (dist || 1),
    })
  }
  hits.sort((a, b) => a.dist - b.dist || a.index - b.index)
  return hits
}

function pickCross(hits: EdgeHit[], primary: EdgeHit): EdgeHit | undefined {
  return hits.find((hit) => {
    if (hit.index === primary.index) return false
    return Math.abs(hit.nx * primary.nx + hit.ny * primary.ny) <= 0.72
  })
}

function ringDistance(point: Point, poly: Point[]): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    best = Math.min(best, distanceToSegment(point, poly[i], poly[(i + 1) % poly.length]))
  }
  return best
}

function centroidOf(poly: Point[]): Point {
  if (poly.length === 0) return { x: 0, y: 0 }
  let x = 0
  let y = 0
  for (const point of poly) {
    x += point.x
    y += point.y
  }
  return { x: x / poly.length, y: y / poly.length }
}

function coversLines(box: PlanBox, model: RoofModel): boolean {
  for (let i = 0; i < model.walls.length; i++) {
    if (segmentHitsBox(model.walls[i], model.walls[(i + 1) % model.walls.length], box)) return true
  }
  for (const seg of model.skeleton) {
    if (seg.kind === 'verge') continue
    if (segmentHitsBox(seg.a, seg.b, box)) return true
  }
  return false
}

function segmentHitsBox(a: Point, b: Point, box: PlanBox): boolean {
  for (let i = 0; i <= 8; i++) {
    const t = i / 8
    const x = a.x + (b.x - a.x) * t
    const y = a.y + (b.y - a.y) * t
    if (Math.abs(x - box.x) <= box.w / 2 && Math.abs(y - box.y) <= box.h / 2) return true
  }
  return false
}

function noteSize(lines: string[], zoom: number): { w: number; h: number } {
  const widest = Math.max(...lines.map((line) => line.length))
  return {
    w: (widest * 7.4 + 16) / zoom,
    h: (lines.length * 15 + 10) / zoom,
  }
}

function textWidth(text: string, zoom: number): number {
  return (text.length * 7.4 + 8) / zoom
}

function dimBox(a: Point, b: Point, offset: Point, text: string, zoom: number): PlanBox {
  return rotatedAabb(
    (a.x + b.x) / 2 + offset.x,
    (a.y + b.y) / 2 + offset.y,
    textWidth(text, zoom),
    18 / zoom,
    Math.atan2(b.y - a.y, b.x - a.x),
  )
}

function rotatedAabb(x: number, y: number, w: number, h: number, angle: number): PlanBox {
  const c = Math.abs(Math.cos(angle))
  const s = Math.abs(Math.sin(angle))
  return { x, y, w: w * c + h * s, h: w * s + h * c }
}

function inflate(box: PlanBox, gap: number): PlanBox {
  return { x: box.x, y: box.y, w: box.w + gap, h: box.h + gap }
}

function overlapScore(box: PlanBox, obstacles: PlanBox[]): number {
  let score = 0
  for (const item of obstacles) score += overlapArea(box, item)
  return score
}

function overlapArea(a: PlanBox, b: PlanBox): number {
  const dx =
    Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)
  const dy =
    Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2)
  if (dx <= 0 || dy <= 0) return 0
  return dx * dy
}
