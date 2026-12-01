import type { Point } from '../../types'
import { PX_PER_METER } from '../../types'
import type { RoofMode, RoofModel, RoofSettings, SkeletonEdge, TimberMember, TimberType } from './types'
import { analyzePlan, isSelfIntersecting } from './analyze'
import { buildEdges, clamp, longEdges, offsetPolygon } from './eave'
import { buildFaces, facesFromSkeleton } from './faces'
import { buildRafters, mauerlatMembers, raftersAlongSkeleton, skeletonMembers, trimRaftersToValleys, valleyToRidgeJacks, vergeMembers, vergeRafters } from './rafters'
import { connectValleys, fillMissingRidges, levelRidges, skeletonFromRafters, straightSkeleton, tieRidgeJoints } from './skeleton'

export function defaultRoofSettings(): RoofSettings {
  return {
    pitchDeg: 30,
    eaveOverhangM: 0.4,
    rafterSpacingM: 0.6,
    mode: 'hip',
    gableWall: null,
    bayWalls: [],
  }
}

/** The chosen gable wall, on any closed plan. */
export function gableEndIndices(points: Point[], wallIndex: number | null): number[] {
  if (wallIndex == null || points.length < 3) return []
  if (wallIndex < 0 || wallIndex >= points.length) return []
  return [wallIndex]
}

export function memberTitle(type: TimberType): string {
  switch (type) {
    case 'common-rafter':
      return 'Рядовое стропило'
    case 'jack-rafter':
      return 'Нарожник'
    case 'hip-rafter':
      return 'Накосное стропило'
    case 'valley-rafter':
      return 'Ендовное стропило'
    case 'verge-rafter':
      return 'Ветровое стропило'
    case 'ridge-board':
      return 'Коньковая доска'
    case 'mauerlat':
      return 'Мауэрлат'
  }
}

export function buildRoof(points: Point[], settings: RoofSettings): RoofModel {
  const analysis = analyzePlan(points)
  const empty: RoofModel = {
    ok: false,
    errors: analysis.errors,
    notes: [],
    modeUsed: 'hip',
    pitchDeg: settings.pitchDeg,
    analysis,
    eave: points,
    walls: points,
    faces: [],
    skeleton: [],
    members: [],
    wallPlateZM: 0,
    ridgeHeightM: 0,
    ridgeEdited: false,
  }
  if (!analysis.valid) return empty

  const pitch = clamp(settings.pitchDeg, 8, 60)
  const k = Math.tan((pitch * Math.PI) / 180)
  const overhangPx = Math.max(0, settings.eaveOverhangM) * PX_PER_METER
  const spacingPx = Math.max(0.25, settings.rafterSpacingM) * PX_PER_METER

  const wallEdges = buildEdges(points)
  const offset = overhangPx > 1 ? offsetPolygon(points, wallEdges, overhangPx) : points.slice()
  const eave =
    offset && !isSelfIntersecting(offset) && offset.length === points.length
      ? offset
      : points.slice()
  const overhangUsed = eave === points && overhangPx > 1 ? 0 : overhangPx
  const notes: string[] = []
  if (overhangPx > 1 && overhangUsed === 0) {
    notes.push('Свес слишком большой для этого контура — карниз оставлен по стенам.')
  }
  notes.push('Геометрия скатов. Сечения и несущая способность по нормам здесь не считаются.')

  const eaveEdges = buildEdges(eave)
  const eaveAnalysis = analyzePlan(eave)
  let modeUsed: RoofMode = 'hip'
  let gableIndex: number | null = null
  if (settings.mode === 'gable' && settings.gableWall != null) {
    gableIndex = gableEndIndices(eave, settings.gableWall)[0] ?? null
    if (gableIndex == null) {
      notes.push('Эту стену нельзя сделать фронтоном. Построена вальмовая.')
    } else {
      modeUsed = 'gable'
    }
  } else if (settings.mode === 'gable') {
    if (analysis.isRectangle) modeUsed = 'gable'
    else notes.push('Двускатная схема только для прямоугольника. Для этого плана построена вальмовая.')
  }

  const planeEdges =
    modeUsed !== 'gable'
      ? eaveEdges
      : gableIndex != null
        ? eaveEdges.filter((edge) => edge.index !== gableIndex)
        : longEdges(eaveEdges)
  if (modeUsed === 'gable' && gableIndex != null) {
    notes.push(
      `Фронтон на стене ${gableIndex + 1}. Конёк упирается только в этот торец, остальные стены остаются скатами.`,
    )
  }
  const bayWalls = (settings.bayWalls ?? []).filter(
    (index) => index >= 0 && index < eaveEdges.length && index !== gableIndex,
  )
  if (bayWalls.length > 0) {
    notes.push('Эркер только на отмеченных стенах: их конёк горизонтальный. Остальные углы поднимаются к своей высоте.')
  }

  let skeleton: SkeletonEdge[]
  let rafters: TimberMember[]
  if (modeUsed === 'gable' && gableIndex != null) {
    skeleton = levelRidges(
      fillMissingRidges(
        eaveEdges,
        eave,
        connectValleys(tieRidgeJoints(straightSkeleton(eave, eaveEdges, eaveAnalysis, k, gableIndex))),
        k,
        gableIndex,
      ),
      eaveEdges,
      bayWalls,
    )
    rafters = raftersAlongSkeleton(eaveEdges, skeleton, spacingPx, k, gableIndex)
    rafters = trimRaftersToValleys(rafters, skeleton)
    rafters = rafters.concat(valleyToRidgeJacks(eaveEdges, skeleton, spacingPx, rafters))
  } else if (modeUsed === 'gable') {
    const built = buildRafters(planeEdges, eaveEdges, spacingPx, k, modeUsed)
    skeleton = levelRidges(skeletonFromRafters(built.hits, eave, eaveEdges, eaveAnalysis, k), eaveEdges, bayWalls)
    rafters = built.members
  } else {
    skeleton = levelRidges(
      fillMissingRidges(
        eaveEdges,
        eave,
        connectValleys(tieRidgeJoints(straightSkeleton(eave, eaveEdges, eaveAnalysis, k))),
        k,
      ),
      eaveEdges,
      bayWalls,
    )
    rafters = raftersAlongSkeleton(eaveEdges, skeleton, spacingPx, k)
    rafters = trimRaftersToValleys(rafters, skeleton)
    rafters = rafters.concat(valleyToRidgeJacks(eaveEdges, skeleton, spacingPx, rafters))
  }
  const faces =
    modeUsed === 'gable' && gableIndex == null
      ? buildFaces(eave, planeEdges)
      : facesFromSkeleton(eaveEdges, skeleton).filter((face) => face.edgeIndex !== gableIndex)
  const linear = skeletonMembers(skeleton)
  const verge =
    modeUsed === 'gable' && gableIndex == null
      ? vergeRafters(eaveEdges, planeEdges, skeleton, k)
      : vergeMembers(skeleton)
  const plateZ = overhangUsed * k
  const mauerlat = mauerlatMembers(points, plateZ)

  const members = [...mauerlat, ...linear, ...verge, ...rafters]
  const ridgeHeightM =
    members.reduce((m, item) => Math.max(m, item.z0, item.z1), 0) / PX_PER_METER

  return {
    ok: true,
    errors: [],
    notes,
    modeUsed,
    pitchDeg: pitch,
    analysis,
    eave,
    walls: points,
    faces,
    skeleton,
    members,
    wallPlateZM: plateZ / PX_PER_METER,
    ridgeHeightM,
    ridgeEdited: false,
  }
}
