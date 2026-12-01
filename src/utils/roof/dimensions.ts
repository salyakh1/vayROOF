import type { Point } from '../../types'
import { distance, pointInPolygon } from '../geometry'
import { pxToMm } from './elements'
import { elementGraph, sideClearances, type ElementGraph, type ElementReference, type GraphElement } from './references'
import type { RoofModel } from './types'

/**
 * Dimension lines in the same pixel space as RoofModel.
 * The value is millimetres taken from the reference, not from a rounded metre label.
 */

export type Dimension = {
  id: string
  chain: 'overall' | 'walls' | 'binding'
  startId: string
  endId: string
  from: Point
  to: Point
  lineFrom: Point
  lineTo: Point
  valueMm: number
  direction: 'horizontal' | 'vertical' | 'aligned'
  label: string
}

const WALL_OFFSET = 40
const OVERALL_OFFSET = 86

export function dimensionChains(model: RoofModel): Dimension[] {
  return chainsFrom(model, elementGraph(model))
}

export function chainsFrom(model: RoofModel, graph: ElementGraph): Dimension[] {
  if (!model.ok || model.walls.length < 3) return []
  const dims: Dimension[] = []
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of model.walls) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  const corners = graph.elements.filter((item) => item.kind === 'corner')
  dims.push(
    overall(
      'overall-x',
      'horizontal',
      { x: minX, y: maxY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY + OVERALL_OFFSET },
      { x: maxX, y: maxY + OVERALL_OFFSET },
      pxToMm(maxX - minX),
      corners,
    ),
  )
  dims.push(
    overall(
      'overall-y',
      'vertical',
      { x: minX, y: minY },
      { x: minX, y: maxY },
      { x: minX - OVERALL_OFFSET, y: minY },
      { x: minX - OVERALL_OFFSET, y: maxY },
      pxToMm(maxY - minY),
      corners,
    ),
  )

  for (const wall of graph.elements.filter((item) => item.kind === 'wall')) {
    const normal = outward(model.walls, wall.sourceIndex)
    const start = graph.references.find((item) => item.elementId === wall.id && item.referenceType === 'start')
    const end = graph.references.find((item) => item.elementId === wall.id && item.referenceType === 'end')
    dims.push({
      id: `wall-${wall.id}`,
      chain: 'walls',
      startId: start?.targetId ?? wall.id,
      endId: end?.targetId ?? wall.id,
      from: wall.a,
      to: wall.b,
      lineFrom: shift(wall.a, normal, WALL_OFFSET),
      lineTo: shift(wall.b, normal, WALL_OFFSET),
      valueMm: wall.lengthMm,
      direction: 'aligned',
      label: String(wall.lengthMm),
    })
  }
  return dims
}

/** Bindings of one element. A ridge shows the setback on every side. */
export function bindingDimensions(graph: ElementGraph, elementId: string): Dimension[] {
  const element = graph.elements.find((item) => item.id === elementId)
  if (!element) return []
  if (element.memberType === 'ridge-board') return ridgeSideDimensions(elementId, graph)
  const targetById = new Map(graph.elements.map((item) => [item.id, item]))
  const dims: Dimension[] = []
  for (const ref of graph.references) {
    if (ref.elementId !== elementId || ref.distanceMm < 50) continue
    if (ref.referenceType === 'onSlope') continue
    if (ref.referenceType === 'start' && ref.direction !== 'along') continue
    const target = targetById.get(ref.targetId)
    if (!target) continue
    const measured = measuredLine(element, target, ref)
    dims.push({
      id: `bind-${elementId}-${ref.referenceType}-${ref.targetId}`,
      chain: 'binding',
      startId: elementId,
      endId: ref.targetId,
      from: measured.from,
      to: measured.to,
      lineFrom: measured.from,
      lineTo: measured.to,
      valueMm: ref.distanceMm,
      direction: ref.direction === 'along' ? 'aligned' : ref.direction === 'left' || ref.direction === 'right' ? 'horizontal' : 'vertical',
      label: String(ref.distanceMm),
    })
  }
  return dims
}

export function dimensionOutside(model: RoofModel, dimension: Dimension): boolean {
  const mid = {
    x: (dimension.lineFrom.x + dimension.lineTo.x) / 2,
    y: (dimension.lineFrom.y + dimension.lineTo.y) / 2,
  }
  return !pointInPolygon(mid, model.walls)
}

function ridgeSideDimensions(elementId: string, graph: ElementGraph): Dimension[] {
  return sideClearances(graph, elementId).map((side) => ({
    id: `side-${elementId}-${side.label}-${side.targetId}`,
    chain: 'binding' as const,
    startId: elementId,
    endId: side.targetId,
    from: side.from,
    to: side.to,
    lineFrom: { x: side.from.x + side.nudge.x, y: side.from.y + side.nudge.y },
    lineTo: { x: side.to.x + side.nudge.x, y: side.to.y + side.nudge.y },
    valueMm: side.distanceMm,
    direction: 'aligned' as const,
    label: String(side.distanceMm),
  }))
}

function measuredLine(element: GraphElement, target: GraphElement, ref: ElementReference) {
  if (ref.referenceType === 'start' && ref.direction === 'along') {
    return { from: target.a, to: ref.at }
  }
  if (ref.referenceType === 'nearestCorner') {
    const from = distance(element.a, ref.at) <= distance(element.b, ref.at) ? element.a : element.b
    return { from, to: ref.at }
  }
  return { from: { x: (element.a.x + element.b.x) / 2, y: (element.a.y + element.b.y) / 2 }, to: ref.at }
}

function overall(
  id: string,
  direction: 'horizontal' | 'vertical',
  from: Point,
  to: Point,
  lineFrom: Point,
  lineTo: Point,
  valueMm: number,
  corners: GraphElement[],
): Dimension {
  return {
    id,
    chain: 'overall',
    startId: nearestId(corners, from),
    endId: nearestId(corners, to),
    from,
    to,
    lineFrom,
    lineTo,
    valueMm,
    direction,
    label: String(valueMm),
  }
}

function nearestId(corners: GraphElement[], point: Point): string {
  let best = corners[0]
  let bestDist = best ? distance(best.a, point) : Infinity
  for (const corner of corners) {
    const gap = distance(corner.a, point)
    if (gap < bestDist) {
      best = corner
      bestDist = gap
    }
  }
  return best?.id ?? 'bounds'
}

function outward(poly: Point[], index: number): Point {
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

function shift(point: Point, normal: Point, offset: number): Point {
  return { x: point.x + normal.x * offset, y: point.y + normal.y * offset }
}
