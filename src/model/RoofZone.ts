export type ZoneRoofType = 'hip' | 'gable'

/** One roof on one volume. The current solver still reads RoofSettings, not this record. */
export type RoofZone = {
  id: string
  volumeId: string
  contourId: string
  roofType: ZoneRoofType
  slopeDeg: number
  eaveMm: number
  gableWallIds: string[]
}
