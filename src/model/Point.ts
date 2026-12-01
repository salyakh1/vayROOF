/** A plan vertex. Coordinates are millimetres in the plan axes: X right, Y down. */
export type HousePoint = {
  id: string
  xMm: number
  yMm: number
  elevationMm: number
  lockedX: boolean
  lockedY: boolean
  label?: string
}
