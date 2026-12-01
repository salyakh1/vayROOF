export type WallFace = 'exterior' | 'interior'

/** A wall between two points. Interior walls are not part of the roof ring. */
export type HouseWall = {
  id: string
  volumeId: string
  startPointId: string
  endPointId: string
  type: WallFace
  thicknessMm: number
  heightMm: number
  levelId: string
}

/** One straight run of a wall. The id follows the wall id, not the array position. */
export type WallSegment = {
  id: string
  wallId: string
  startPointId: string
  endPointId: string
  lengthMm: number
}
