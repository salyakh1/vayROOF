export type Point = {
  x: number
  y: number
}

/** Closed or in-progress house outline made of walls (edges). */
export type Contour = {
  id: string
  points: Point[]
  closed: boolean
}

export type Wall = {
  index: number
  start: Point
  end: Point
  center: Point
  /** Outward-ish normal for label offset (unit-ish). */
  normal: Point
  lengthPx: number
  lengthM: number
  /** Distance from start endpoint to wall center (meters). */
  toCenterFromStartM: number
  /** Distance from end endpoint to wall center (meters). */
  toCenterFromEndM: number
}

/** Selected wall inside a contour. */
export type WallRef = {
  contourId: string
  wallIndex: number
}

export type ViewTransform = {
  /** Screen pixels per world pixel (1 = 100%). */
  zoom: number
  /** Pan offset in screen pixels. */
  panX: number
  panY: number
}

export type AppStage = 'contour' | 'framing' | 'roof' | 'drawing'

/** Beam runs along this axis across the house. */
export type BeamDirection = 'horizontal' | 'vertical'

export type FramingSettings = {
  showMauerlat: boolean
  showBeams: boolean
  direction: BeamDirection
  /** Spacing between ceiling beams (meters). */
  spacingM: number
  /** How far beams stick out beyond the walls (meters). */
  overhangM: number
  /** Offset of the first beam from the bbox edge (meters). */
  firstOffsetM: number
}

export type BeamSegment = {
  index: number
  start: Point
  end: Point
  /** Full length including overhang. */
  lengthM: number
  /** Length inside walls only. */
  spanM: number
}

export type MauerlatSegment = {
  start: Point
  end: Point
  lengthM: number
}

export type FramingLayout = {
  mauerlat: MauerlatSegment[]
  beams: BeamSegment[]
}

/** World pixels per meter at zoom = 1 */
export const PX_PER_METER = 40

export const ZOOM_MIN = 0.35
export const ZOOM_MAX = 3.5
export const ZOOM_STEP = 0.15

/** Snap distance to close polygon on first vertex (screen px) */
export const CLOSE_SNAP_PX = 14

/** Min segment length to accept a new point (screen px) */
export const MIN_WALL_PX = 8
