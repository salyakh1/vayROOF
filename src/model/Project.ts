import type { HouseModel } from './HouseModel'

/** The file the editor saves. One project holds one house model. */
export type Project = {
  id: string
  name: string
  house: HouseModel
}
