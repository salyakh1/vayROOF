/** The turn where two exterior walls meet. */
export type PlanCorner = {
  pointId: string
  xMm: number
  yMm: number
  interiorDeg: number | null
  exteriorDeg: number | null
  prevWallId: string | null
  nextWallId: string | null
}
