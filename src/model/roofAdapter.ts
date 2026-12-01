import type { Point } from '../types'
import { buildRoof, type RoofModel, type RoofSettings } from '../utils/roof'
import { exteriorWalls, roofRingPx, type HouseModel, type RoofZone } from './HouseModel'

export type RoofSolveInput = {
  points: Point[]
  settings: RoofSettings
  zoneId: string | null
}

/** The zone that drives the current solver: the main volume, lowest priority. */
export function mainRoofZone(model: HouseModel): RoofZone | null {
  const main = model.volumes.find((volume) => volume.type === 'main')
  if (!main) return null
  return (
    model.roofZones
      .filter((zone) => zone.volumeId === main.id)
      .slice()
      .sort((a, b) => a.priority - b.priority)[0] ?? null
  )
}

/**
 * HouseModel → the arguments of the existing buildRoof.
 * A live RoofSettings from the current UI wins, so the sliders stay in charge.
 * Without it, the main roof zone supplies pitch, eave and gable wall.
 * Shed, flat and custom stay recorded on the zone; this solver still builds a hip.
 */
export function roofInputFromHouse(model: HouseModel, live?: RoofSettings): RoofSolveInput | null {
  const points = roofRingPx(model)
  if (points.length < 3) return null
  const zone = mainRoofZone(model)
  const ring = exteriorWalls(model)
  const gableWall = wallIndex(ring, zone?.gableWallIds[0])
  const bayWalls = unique(
    model.bays.flatMap((bay) => bay.wallIds.map((id) => wallIndex(ring, id))).filter((index): index is number => index != null),
  )
  const fromZone: RoofSettings = {
    pitchDeg: zone?.slopeDeg ?? 30,
    eaveOverhangM: (zone?.eaveMm ?? 400) / 1000,
    rafterSpacingM: live?.rafterSpacingM ?? 0.6,
    mode: zone?.roofType === 'gable' ? 'gable' : 'hip',
    gableWall,
    bayWalls,
  }
  return {
    points,
    zoneId: zone?.id ?? null,
    settings: live ? { ...fromZone, ...live } : fromZone,
  }
}

export function buildRoofFromHouse(model: HouseModel, live?: RoofSettings): RoofModel | null {
  const input = roofInputFromHouse(model, live)
  if (!input) return null
  return buildRoof(input.points, input.settings)
}

function wallIndex(walls: { id: string }[], wallId: string | undefined): number | null {
  if (!wallId) return null
  const index = walls.findIndex((wall) => wall.id === wallId)
  return index < 0 ? null : index
}

function unique(values: number[]): number[] {
  return [...new Set(values)]
}
