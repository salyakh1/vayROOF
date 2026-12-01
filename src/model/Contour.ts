/** The closed exterior ring. This is the only outline the roof solver reads. */
export type BuildingContour = {
  id: string
  pointIds: string[]
  closed: boolean
  levelId: string
}
