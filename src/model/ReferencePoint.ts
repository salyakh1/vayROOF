/** A named survey point. Coordinates are millimetres. */
export type ReferencePoint = {
  id: string
  name: string
  xMm: number
  yMm: number
  elevationMm: number
}
