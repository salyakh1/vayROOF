import type {
  BeamSegment,
  Contour,
  FramingLayout,
  FramingSettings,
  Point,
} from '../types'
import { PX_PER_METER } from '../types'
import { distance, getWallsOutward, midpoint } from './geometry'

export function defaultFramingSettings(): FramingSettings {
  return {
    showMauerlat: true,
    showBeams: true,
    direction: 'horizontal',
    spacingM: 0.6,
    overhangM: 0.5,
    firstOffsetM: 0,
  }
}

export function buildFramingLayout(
  contour: Contour,
  settings: FramingSettings,
): FramingLayout {
  if (!contour.closed || contour.points.length < 3) {
    return { mauerlat: [], beams: [] }
  }

  const walls = getWallsOutward(contour)
  const mauerlat = walls.map((w) => ({
    start: w.start,
    end: w.end,
    lengthM: w.lengthM,
  }))

  const beams = settings.showBeams
    ? computeBeams(contour.points, settings)
    : []

  return {
    mauerlat: settings.showMauerlat ? mauerlat : [],
    beams,
  }
}

function boundingBox(points: Point[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { minX, minY, maxX, maxY }
}

/**
 * Ceiling beams: parallel lines across the polygon.
 * - horizontal: beams run left↔right, spaced along Y
 * - vertical: beams run top↔bottom, spaced along X
 * Each beam is clipped to polygon spans, then extended by overhang on both ends.
 */
function computeBeams(
  polygon: Point[],
  settings: FramingSettings,
): BeamSegment[] {
  const box = boundingBox(polygon)
  const spacingPx = Math.max(0.15, settings.spacingM) * PX_PER_METER
  const overhangPx = Math.max(0, settings.overhangM) * PX_PER_METER
  const offsetPx = Math.max(0, settings.firstOffsetM) * PX_PER_METER
  const beams: BeamSegment[] = []

  if (settings.direction === 'horizontal') {
    const start = box.minY + offsetPx
    for (let y = start, i = 0; y <= box.maxY + 0.5; y += spacingPx, i++) {
      const spans = horizontalSpans(polygon, y)
      for (const [x0, x1] of spans) {
        beams.push({
          index: beams.length,
          start: { x: x0 - overhangPx, y },
          end: { x: x1 + overhangPx, y },
          lengthM: (x1 - x0 + overhangPx * 2) / PX_PER_METER,
          spanM: (x1 - x0) / PX_PER_METER,
        })
      }
      if (i > 400) break
    }
  } else {
    const start = box.minX + offsetPx
    for (let x = start, i = 0; x <= box.maxX + 0.5; x += spacingPx, i++) {
      const spans = verticalSpans(polygon, x)
      for (const [y0, y1] of spans) {
        beams.push({
          index: beams.length,
          start: { x, y: y0 - overhangPx },
          end: { x, y: y1 + overhangPx },
          lengthM: (y1 - y0 + overhangPx * 2) / PX_PER_METER,
          spanM: (y1 - y0) / PX_PER_METER,
        })
      }
      if (i > 400) break
    }
  }

  return beams
}

/** Intersect horizontal line y=const with polygon → sorted interior [x0,x1] spans. */
function horizontalSpans(polygon: Point[], y: number): Array<[number, number]> {
  const xs: number[] = []
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]
    const b = polygon[(i + 1) % polygon.length]
    if (Math.abs(a.y - b.y) < 1e-9) continue
    const ymin = Math.min(a.y, b.y)
    const ymax = Math.max(a.y, b.y)
    // Half-open to avoid double-counting vertices
    if (y < ymin || y >= ymax) continue
    const t = (y - a.y) / (b.y - a.y)
    xs.push(a.x + t * (b.x - a.x))
  }
  xs.sort((p, q) => p - q)
  const spans: Array<[number, number]> = []
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] - xs[i] > 1) spans.push([xs[i], xs[i + 1]])
  }
  return spans
}

function verticalSpans(polygon: Point[], x: number): Array<[number, number]> {
  const ys: number[] = []
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]
    const b = polygon[(i + 1) % polygon.length]
    if (Math.abs(a.x - b.x) < 1e-9) continue
    const xmin = Math.min(a.x, b.x)
    const xmax = Math.max(a.x, b.x)
    if (x < xmin || x >= xmax) continue
    const t = (x - a.x) / (b.x - a.x)
    ys.push(a.y + t * (b.y - a.y))
  }
  ys.sort((p, q) => p - q)
  const spans: Array<[number, number]> = []
  for (let i = 0; i + 1 < ys.length; i += 2) {
    if (ys[i + 1] - ys[i] > 1) spans.push([ys[i], ys[i + 1]])
  }
  return spans
}

export function framingSummary(layout: FramingLayout, settings: FramingSettings) {
  const mauerlatM = layout.mauerlat.reduce((s, m) => s + m.lengthM, 0)
  const beamsM = layout.beams.reduce((s, b) => s + b.lengthM, 0)
  return {
    mauerlatCount: layout.mauerlat.length,
    mauerlatM,
    beamCount: layout.beams.length,
    beamsM,
    spacingM: settings.spacingM,
    overhangM: settings.overhangM,
  }
}

export function sampleBeamLabelPoint(beam: BeamSegment): Point {
  return midpoint(beam.start, beam.end)
}

export function beamIsShort(beam: BeamSegment): boolean {
  return distance(beam.start, beam.end) < PX_PER_METER * 0.4
}
