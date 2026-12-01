export type WallFace = 'exterior' | 'interior'

/** A wall between two points. Interior walls are not part of the roof ring. */
export type HouseWall = {
  id: string
  startPointId: string
  endPointId: string
  type: WallFace
  thicknessMm: number
  heightMm: number
  levelId: string
}
