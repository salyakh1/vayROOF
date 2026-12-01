/** A plan axis. Position is millimetres from the origin, not a pixel grid line. */
export type PlanAxis = {
  id: string
  name: string
  orientation: 'horizontal' | 'vertical'
  positionMm: number
}
