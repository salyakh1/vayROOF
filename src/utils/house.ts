import type { Contour, Point } from '../types'
import { PX_PER_METER } from '../types'
import { distance } from './geometry'

/**
 * One plan coordinate system for the whole program.
 * X grows right, Y grows down the plan, Z grows up.
 * The roof solver, the 3D scene and the drawing all read these same pixels.
 * Millimetres are that length converted, not a second drawing.
 */
export type CoordinateSystem = {
  pxPerMeter: number
}

export type HouseCorner = {
  id: string
  index: number
  x: number
  y: number
  xMm: number
  yMm: number
  /** Angle inside the house. Missing on an open end. */
  interiorDeg: number | null
  /** 360° minus the interior angle. */
  exteriorDeg: number | null
  prevWallId: string | null
  nextWallId: string | null
}

export type HouseWall = {
  id: string
  index: number
  startId: string
  endId: string
  lengthMm: number
  /** Bearing from +X, degrees, in the plan axes. */
  angleDeg: number
  gable: boolean
  /** The user marked this wall as a bay, so its ridge stays level. */
  bay: boolean
  /** Roof overhang currently applied to this wall. One value for every wall until each side has its own. */
  overhangMm: number
}

export type HouseModel = {
  contourId: string
  closed: boolean
  coordinates: CoordinateSystem
  corners: HouseCorner[]
  walls: HouseWall[]
}

const MIN_LENGTH_MM = 200
const MAX_LENGTH_MM = 200_000

export function buildHouse(
  contour: Contour,
  options?: { gableWall?: number | null; bayWalls?: number[]; overhangM?: number },
): HouseModel {
  const overhangMm = Math.round((options?.overhangM ?? 0) * 1000)
  const gableWall = options?.gableWall
  const bayWalls = options?.bayWalls ?? []
  const closed = contour.closed && contour.points.length >= 3
  const corners: HouseCorner[] = contour.points.map((point, index) => ({
    id: mark('C', index),
    index,
    x: point.x,
    y: point.y,
    xMm: pxToMm(point.x),
    yMm: pxToMm(point.y),
    interiorDeg: closed ? interiorAt(contour.points, index) : null,
    exteriorDeg: closed ? 360 - interiorAt(contour.points, index) : null,
    prevWallId: null,
    nextWallId: null,
  }))

  const edgeCount = closed ? contour.points.length : Math.max(0, contour.points.length - 1)
  const walls: HouseWall[] = []
  for (let index = 0; index < edgeCount; index++) {
    const start = contour.points[index]
    const end = contour.points[(index + 1) % contour.points.length]
    const id = mark('W', index)
    walls.push({
      id,
      index,
      startId: mark('C', index),
      endId: mark('C', (index + 1) % contour.points.length),
      lengthMm: pxToMm(distance(start, end)),
      angleDeg: bearingDeg(start, end),
      gable: gableWall === index,
      bay: bayWalls.includes(index),
      overhangMm,
    })
    const startCorner = corners[index]
    const endCorner = corners[(index + 1) % contour.points.length]
    if (startCorner) startCorner.nextWallId = id
    if (endCorner) endCorner.prevWallId = id
  }

  return {
    contourId: contour.id,
    closed,
    coordinates: { pxPerMeter: PX_PER_METER },
    corners,
    walls,
  }
}

/**
 * Sets one wall to an exact millimetre length.
 * The start corner stays. On a straight wall the whole line of that end moves,
 * so a rectangle stays a rectangle. A slanted wall shifts the following corners
 * together and the closing side takes up the difference.
 */
export function setWallLengthMm(contour: Contour, wallIndex: number, lengthMm: number): Contour {
  if (!Number.isFinite(lengthMm) || lengthMm < MIN_LENGTH_MM || lengthMm > MAX_LENGTH_MM) return contour
  const closed = contour.closed && contour.points.length >= 3
  const edgeCount = closed ? contour.points.length : contour.points.length - 1
  if (wallIndex < 0 || wallIndex >= edgeCount) return contour
  const endIndex = (wallIndex + 1) % contour.points.length
  const start = contour.points[wallIndex]
  const end = contour.points[endIndex]
  const alongX = end.x - start.x
  const alongY = end.y - start.y
  const lengthPx = Math.hypot(alongX, alongY)
  if (lengthPx < 1e-6) return contour
  const nextPx = (lengthMm / 1000) * PX_PER_METER
  const straight = Math.min(Math.abs(alongX), Math.abs(alongY)) <= 1.5
  let dx: number
  let dy: number
  if (straight && Math.abs(alongX) >= Math.abs(alongY)) {
    const sign = Math.sign(alongX) || 1
    dx = start.x + sign * nextPx - end.x
    dy = 0
  } else if (straight) {
    const sign = Math.sign(alongY) || 1
    dx = 0
    dy = start.y + sign * nextPx - end.y
  } else {
    dx = start.x + (alongX / lengthPx) * nextPx - end.x
    dy = start.y + (alongY / lengthPx) * nextPx - end.y
  }
  if (Math.hypot(dx, dy) < 0.05) return contour

  const points = contour.points.map((point, index) => {
    if (straight && closed) {
      const onEndLine = Math.abs(alongX) >= Math.abs(alongY)
        ? Math.abs(point.x - end.x) <= 1.5
        : Math.abs(point.y - end.y) <= 1.5
      return onEndLine ? { x: point.x + dx, y: point.y + dy } : point
    }
    if (!closed) return index >= endIndex ? { x: point.x + dx, y: point.y + dy } : point
    if (index === 0 || index < endIndex) return point
    return { x: point.x + dx, y: point.y + dy }
  })
  return { ...contour, points }
}

export function mark(letter: string, index: number): string {
  return `${letter}-${String(index + 1).padStart(2, '0')}`
}

function pxToMm(px: number): number {
  return Math.round((px / PX_PER_METER) * 1000)
}

function bearingDeg(start: Point, end: Point): number {
  const deg = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI
  return Math.round((deg + 360) % 360)
}

/** Same interior angle the roof analysis uses, so a corner has one number everywhere. */
function interiorAt(points: Point[], index: number): number {
  const n = points.length
  let area = 0
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    area += a.x * b.y - b.x * a.y
  }
  const prev = points[(index - 1 + n) % n]
  const cur = points[index]
  const next = points[(index + 1) % n]
  const cross = (cur.x - prev.x) * (next.y - cur.y) - (cur.y - prev.y) * (next.x - cur.x)
  const dot = (cur.x - prev.x) * (next.x - cur.x) + (cur.y - prev.y) * (next.y - cur.y)
  let turn = Math.atan2(cross, dot)
  if (area < 0) turn = -turn
  let interior = Math.PI - turn
  if (interior <= 0) interior += Math.PI * 2
  if (interior > Math.PI * 2) interior -= Math.PI * 2
  return (interior * 180) / Math.PI
}
