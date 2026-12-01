export type BayKind = 'rectangular' | 'polygonal'

/**
 * A bay volume on a host wall. Its own outline is cut into the plan in a later phase;
 * until then contourId is the host contour and pointIds may be empty.
 */
export type Bay = {
  id: string
  type: BayKind
  pointIds: string[]
  wallIds: string[]
  volumeId: string
  contourId: string
  projectionMm: number
  widthMm: number
  depthMm: number
  roofZoneIds: string[]
}
