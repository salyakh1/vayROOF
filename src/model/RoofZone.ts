export type ZoneRoofType = 'hip' | 'gable' | 'shed' | 'flat' | 'custom'

export type RidgeDirection = 'auto' | 'horizontal' | 'vertical' | 'custom'

/**
 * One roof on one volume. slopeDeg is the pitch. The current solver understands hip and gable;
 * shed, flat and custom stay on the record until the solver grows.
 */
export type RoofZone = {
  id: string
  volumeId: string
  contourId: string
  roofType: ZoneRoofType
  slopeDeg: number
  eaveMm: number
  gableWallIds: string[]
  ridgeDirection: RidgeDirection
  priority: number
}
