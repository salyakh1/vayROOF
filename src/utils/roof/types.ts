import type { Point } from '../../types'

export type RoofMode = 'hip' | 'gable'

export type RoofSettings = {
  pitchDeg: number
  eaveOverhangM: number
  rafterSpacingM: number
  mode: RoofMode
  /** Wall index that is a gable. Only that wall loses its slope. */
  gableWall?: number | null
  /** Walls the user marked as a bay. Only those keep a level ridge. */
  bayWalls?: number[]
}

export type CornerKind = 'convex' | 'reflex' | 'flat'

export type PlanAnalysis = {
  valid: boolean
  errors: string[]
  areaM2: number
  perimeterM: number
  isRectangle: boolean
  reflexCount: number
  convexCount: number
  corners: Array<{
    index: number
    kind: CornerKind
    interiorDeg: number
  }>
}

export type SkeletonKind = 'ridge' | 'hip' | 'valley' | 'verge'

export type SkeletonEdge = {
  kind: SkeletonKind
  a: Point
  b: Point
  z0: number
  z1: number
  lengthM: number
  sites: [number, number]
}

export type TimberType =
  | 'common-rafter'
  | 'jack-rafter'
  | 'hip-rafter'
  | 'valley-rafter'
  | 'verge-rafter'
  | 'ridge-board'
  | 'mauerlat'

export type TimberMember = {
  id: string
  type: TimberType
  start: Point
  end: Point
  z0: number
  z1: number
  lengthM: number
  slopeDeg: number
  plumbCutDeg: number
}

export type RoofFace = {
  edgeIndex: number
  polygon: Point[]
}

export type RoofModel = {
  ok: boolean
  errors: string[]
  notes: string[]
  modeUsed: RoofMode
  pitchDeg: number
  analysis: PlanAnalysis
  /** Eave outline the roof planes are built on. */
  eave: Point[]
  /** Original wall ring, mauerlat line. */
  walls: Point[]
  faces: RoofFace[]
  skeleton: SkeletonEdge[]
  members: TimberMember[]
  wallPlateZM: number
  ridgeHeightM: number
  /** User moved or rotated the ridge; rafters were refit to it. */
  ridgeEdited: boolean
}

/** Move, rotate or stretch one ridge. Deltas are relative to the automatic ridge. */
export type RidgeEdit = {
  ridgeIndex: number
  dx: number
  dy: number
  rotation: number
  /** 1 keeps the automatic length. */
  lengthScale?: number
}

/** Pitch and height of one numbered ridge. The two values are stored apart. */
export type RidgeTune = {
  index: number
  pitchDeg: number
  heightM: number
}

/** Extra length at each end of one ridge, in meters. The other end stays put. */
export type RidgeEndStretch = {
  index: number
  endA: number
  endB: number
}

export type Edge = {
  index: number
  a: Point
  b: Point
  nx: number
  ny: number
  c: number
  len: number
}

export type RafterHit = { source: number; hit: number; end: Point }

export type RoofNode = {
  x: number
  y: number
  z: number
  /** How many boards meet here. */
  degree: number
  /** A free end: nothing else arrives at this point. */
  open: boolean
}

/** Drag of one joint. x,y is the point before the drag, on the unshifted roof. */
export type NodeShift = {
  x: number
  y: number
  dx: number
  dy: number
}

export type AddedTimber = {
  id: string
  type: 'ridge-board' | 'common-rafter'
  start: Point
  end: Point
  z0: number
  z1: number
}
