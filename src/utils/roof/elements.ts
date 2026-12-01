import { PX_PER_METER } from '../../types'
import { distanceToSegment } from '../geometry'
import type { Point } from '../../types'
import { buildEdges } from './eave'
import { memberTitle } from './build'
import type { RoofModel, SkeletonKind, TimberMember, TimberType } from './types'

/** Millimeters of a board, taken from the plan after the house lengths are applied. */
export type LengthSource = 'drawn'

export type PiecePoint = {
  xMm: number
  yMm: number
  zMm: number
}

export type PieceSection = {
  thicknessMm: number
  widthMm: number
}

export type RoofSections = {
  mauerlat: PieceSection
  ridge: PieceSection
  hip: PieceSection
  valley: PieceSection
  common: PieceSection
  jack: PieceSection
  verge: PieceSection
}

/** One board, ready for a drawing. Coordinates come from RoofModel and are not recomputed. */
export type RoofElement = {
  id: string
  /** Same mark as the specification row, for example С1. */
  mark: string
  /** Which board inside that mark, starting at 1. */
  piece: number
  type: TimberType
  title: string
  start: PiecePoint
  end: PiecePoint
  lengthMm: number
  heightMm: number
  slopeDeg: number
  section: string
  /** The whole roof is one zone until a part of the house has its own pitch. */
  zone: 'Z-01'
  /** Slope number, the same order as the eaves. Null when the foot is not on an eave. */
  plane: number | null
  /** Structural line the upper end lands on. */
  meets: SkeletonKind | null
  source: LengthSource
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

const ORDER: TimberType[] = [
  'ridge-board',
  'hip-rafter',
  'valley-rafter',
  'common-rafter',
  'jack-rafter',
  'verge-rafter',
  'mauerlat',
]

export function pxToMm(px: number): number {
  return Math.round((px / PX_PER_METER) * 1000)
}

export function metersToMm(meters: number): number {
  return Math.round(meters * 1000)
}

export function formatMm(mm: number): string {
  return `${Math.round(mm)} мм`
}

function pointMm(point: Point, zPx: number): PiecePoint {
  return { xMm: pxToMm(point.x), yMm: pxToMm(point.y), zMm: pxToMm(zPx) }
}

function sectionOf(type: TimberType, sections: RoofSections): string {
  const key =
    type === 'ridge-board'
      ? 'ridge'
      : type === 'hip-rafter'
        ? 'hip'
        : type === 'valley-rafter'
          ? 'valley'
          : type === 'common-rafter'
            ? 'common'
            : type === 'jack-rafter'
              ? 'jack'
              : type === 'mauerlat'
                ? 'mauerlat'
                : 'verge'
  const size = sections[key]
  return `${Math.round(size.thicknessMm)}×${Math.round(size.widthMm)}`
}

function groupKey(member: TimberMember): string {
  const cm = Math.round(member.lengthM * 100)
  const slope = Math.round(member.slopeDeg * 10)
  return `${member.type}|${cm}|${slope}`
}

/** Same grouping as the specification: type, length to the centimetre, slope. */
export function boardMarks(model: RoofModel): Map<string, { mark: string; piece: number }> {
  const buckets = new Map<string, TimberMember[]>()
  for (const member of model.members) {
    if (member.lengthM < 0.05) continue
    const key = groupKey(member)
    const list = buckets.get(key)
    if (list) list.push(member)
    else buckets.set(key, [member])
  }
  const out = new Map<string, { mark: string; piece: number }>()
  const counts: Record<string, number> = {}
  for (const type of ORDER) {
    const keys = [...buckets.keys()].filter((key) => key.startsWith(`${type}|`)).sort()
    for (const key of keys) {
      counts[MARK[type]] = (counts[MARK[type]] ?? 0) + 1
      const mark = `${MARK[type]}${counts[MARK[type]]}`
      const members = buckets.get(key) ?? []
      members.forEach((member, index) => {
        out.set(member.id, { mark, piece: index + 1 })
      })
    }
  }
  return out
}

function footAndHead(member: TimberMember): {
  foot: Point
  footZ: number
  head: Point
  headZ: number
} {
  if (member.z0 <= member.z1) {
    return { foot: member.start, footZ: member.z0, head: member.end, headZ: member.z1 }
  }
  return { foot: member.end, footZ: member.z1, head: member.start, headZ: member.z0 }
}

function planeOf(model: RoofModel, foot: Point): number | null {
  const edges = buildEdges(model.eave)
  let best = Infinity
  let index = -1
  for (const edge of edges) {
    const gap = distanceToSegment(foot, edge.a, edge.b)
    if (gap < best) {
      best = gap
      index = edge.index
    }
  }
  if (index < 0 || best > 22) return null
  return index + 1
}

function meetsOf(model: RoofModel, head: Point): SkeletonKind | null {
  let best = 8
  let kind: SkeletonKind | null = null
  for (const seg of model.skeleton) {
    if (seg.kind === 'verge') continue
    const gap = distanceToSegment(head, seg.a, seg.b)
    if (gap < best) {
      best = gap
      kind = seg.kind
    }
  }
  return kind
}

/** One record per board. Drawings read this instead of measuring the picture again. */
export function roofElements(model: RoofModel, sections: RoofSections): RoofElement[] {
  if (!model.ok) return []
  const marks = boardMarks(model)
  const elements: RoofElement[] = []
  for (const member of model.members) {
    const named = marks.get(member.id)
    if (!named) continue
    const ends = footAndHead(member)
    elements.push({
      id: member.id,
      mark: named.mark,
      piece: named.piece,
      type: member.type,
      title: memberTitle(member.type),
      start: pointMm(member.start, member.z0),
      end: pointMm(member.end, member.z1),
      lengthMm: metersToMm(member.lengthM),
      heightMm: pxToMm(Math.max(member.z0, member.z1)),
      slopeDeg: member.slopeDeg,
      section: sectionOf(member.type, sections),
      zone: 'Z-01',
      plane: planeOf(model, ends.foot),
      meets: meetsOf(model, ends.head),
      source: 'drawn',
    })
  }
  return elements
}
