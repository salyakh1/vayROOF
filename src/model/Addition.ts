/** An attached volume. Its own outline is stored later; the host contour stays the roof ring. */
export type Addition = {
  id: string
  parentVolumeId: string
  volumeId: string
  contourId: string
  connectionWallIds: string[]
  roofZoneIds: string[]
}
