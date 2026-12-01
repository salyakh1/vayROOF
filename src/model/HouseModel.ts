import type { Point } from '../types'
import { PX_PER_METER } from '../types'
import { validateContour } from '../geometry/constraints'
import { bearingDeg, pointAt, spanMm } from '../geometry/dimensions'
import { polygonAreaMm2, ringOrientation, signedAreaMm, type MmPoint } from '../geometry/polygon'
import type { Addition } from './Addition'
import type { PlanAxis } from './Axis'
import type { Bay, BayKind } from './Bay'
import type { BuildingContour } from './Contour'
import type { PlanCorner } from './Corner'
import type { Level } from './Level'
import type { HousePoint } from './Point'
import type { Project } from './Project'
import type { ReferencePoint } from './ReferencePoint'
import type { RidgeDirection, RoofZone, ZoneRoofType } from './RoofZone'
import type { HouseWall, WallFace, WallSegment } from './Wall'

export { validateContour }
export type {
  Addition,
  Bay,
  BayKind,
  BuildingContour,
  HousePoint,
  HouseWall,
  Level,
  PlanAxis,
  PlanCorner,
  Project,
  ReferencePoint,
  RidgeDirection,
  RoofZone,
  WallFace,
  WallSegment,
  ZoneRoofType,
}

export type VolumeKind = 'main' | 'addition' | 'bay' | 'extension'

export type Volume = {
  id: string
  name: string
  type: VolumeKind
  contourId: string
  levelId: string
  elevationMm: number
  wallHeightMm: number
}

export type HouseModel = {
  id: string
  points: HousePoint[]
  walls: HouseWall[]
  contours: BuildingContour[]
  volumes: Volume[]
  bays: Bay[]
  additions: Addition[]
  levels: Level[]
  roofZones: RoofZone[]
  referencePoints: ReferencePoint[]
  axes: PlanAxis[]
}

const MIN_WALL_MM = 200
const MAX_WALL_MM = 200_000
const STRAIGHT_MM = 40

export function createHouse(id: string): HouseModel {
  return {
    id,
    points: [],
    walls: [],
    contours: [],
    volumes: [],
    bays: [],
    additions: [],
    levels: [{ id: 'L-01', name: 'Уровень 0', elevationMm: 0 }],
    roofZones: [],
    referencePoints: [],
    axes: [],
  }
}

export function createProject(id: string, house: HouseModel, name = 'vayROOF'): Project {
  return { id, name, house }
}

export function createPoint(model: HouseModel, xMm: number, yMm: number): { model: HouseModel; pointId: string } | { model: HouseModel; error: string } {
  if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) return { model, error: 'Координата точки не является числом.' }
  const pointId = nextId(model.points, 'P')
  const point: HousePoint = {
    id: pointId,
    xMm,
    yMm,
    elevationMm: model.levels[0]?.elevationMm ?? 0,
    lockedX: false,
    lockedY: false,
  }
  return { model: { ...model, points: [...model.points, point] }, pointId }
}

export function createWall(
  model: HouseModel,
  startPointId: string,
  endPointId: string,
  type: WallFace = 'exterior',
): { model: HouseModel; wallId: string } | { model: HouseModel; error: string } {
  if (startPointId === endPointId) return { model, error: 'Стена не может замкнуться в одну точку.' }
  if (!model.points.some((point) => point.id === startPointId) || !model.points.some((point) => point.id === endPointId)) {
    return { model, error: 'У стены нет начала или конца.' }
  }
  const length = spanMm(pointOf(model, startPointId), pointOf(model, endPointId))
  if (length < 1) return { model, error: 'Стена не может иметь нулевую длину.' }
  const wallId = nextId(model.walls, 'W')
  const wall: HouseWall = {
    id: wallId,
    volumeId: model.volumes.find((volume) => volume.type === 'main')?.id ?? '',
    startPointId,
    endPointId,
    type,
    thicknessMm: 300,
    heightMm: model.volumes[0]?.wallHeightMm ?? 2700,
    levelId: model.levels[0]?.id ?? 'L-01',
  }
  return { model: { ...model, walls: [...model.walls, wall] }, wallId }
}

export function closeContour(model: HouseModel, pointIds: string[]): { model: HouseModel; contourId: string } | { model: HouseModel; error: string } {
  if (pointIds.length < 3) return { model, error: 'Наружный контур должен иметь минимум 3 стены.' }
  if (new Set(pointIds).size !== pointIds.length) return { model, error: 'В контуре повторяется точка.' }
  let next = model
  for (let i = 0; i < pointIds.length; i++) {
    const made = createWall(next, pointIds[i], pointIds[(i + 1) % pointIds.length], 'exterior')
    if ('error' in made) return made
    next = made.model
  }
  const contourId = nextId(next.contours, 'CT')
  const levelId = next.levels[0]?.id ?? 'L-01'
  const level = next.levels.find((item) => item.id === levelId)
  const contour: BuildingContour = { id: contourId, pointIds: [...pointIds], closed: true, levelId }
  const volumeId = nextId(next.volumes, 'V')
  const volume: Volume = {
    id: volumeId,
    name: 'Основной объём',
    type: 'main',
    contourId,
    levelId,
    elevationMm: level?.elevationMm ?? 0,
    wallHeightMm: 2700,
  }
  const zone: RoofZone = {
    id: nextId(next.roofZones, 'Z'),
    volumeId,
    contourId,
    roofType: 'hip',
    slopeDeg: 30,
    eaveMm: 400,
    gableWallIds: [],
    ridgeDirection: 'auto',
    priority: 0,
  }
  next = {
    ...next,
    walls: next.walls.map((wall) =>
      wall.type === 'exterior' && pointIds.includes(wall.startPointId) && pointIds.includes(wall.endPointId)
        ? { ...wall, volumeId }
        : wall,
    ),
    contours: [...next.contours, contour],
    volumes: [...next.volumes, volume],
    roofZones: [...next.roofZones, zone],
  }
  const errors = validateContour(next, contourId)
  if (errors.length > 0) return { model, error: errors[0] }
  return { model: next, contourId }
}

export function movePoint(model: HouseModel, pointId: string, xMm: number, yMm: number): HouseModel {
  if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) return model
  const point = model.points.find((item) => item.id === pointId)
  if (!point) return model
  const nextX = point.lockedX ? point.xMm : xMm
  const nextY = point.lockedY ? point.yMm : yMm
  const moved = replacePoint(model, pointId, { xMm: nextX, yMm: nextY })
  return accept(model, moved)
}

export function setPointLock(model: HouseModel, pointId: string, axis: 'x' | 'y', locked: boolean): HouseModel {
  return {
    ...model,
    points: model.points.map((point) =>
      point.id === pointId ? { ...point, [axis === 'x' ? 'lockedX' : 'lockedY']: locked } : point,
    ),
  }
}

export function setWallLength(model: HouseModel, wallId: string, lengthMm: number): HouseModel {
  if (!Number.isFinite(lengthMm) || lengthMm < MIN_WALL_MM || lengthMm > MAX_WALL_MM) return model
  const wall = model.walls.find((item) => item.id === wallId)
  const contour = exteriorContour(model)
  if (!wall || !contour) return model
  const start = pointOf(model, wall.startPointId)
  const end = pointOf(model, wall.endPointId)
  const alongX = end.xMm - start.xMm
  const alongY = end.yMm - start.yMm
  const length = Math.hypot(alongX, alongY)
  if (length < 1) return model
  const straight = Math.min(Math.abs(alongX), Math.abs(alongY)) <= STRAIGHT_MM
  let dx = 0
  let dy = 0
  if (straight && Math.abs(alongX) >= Math.abs(alongY)) dx = start.xMm + Math.sign(alongX || 1) * lengthMm - end.xMm
  else if (straight) dy = start.yMm + Math.sign(alongY || 1) * lengthMm - end.yMm
  else {
    dx = start.xMm + (alongX / length) * lengthMm - end.xMm
    dy = start.yMm + (alongY / length) * lengthMm - end.yMm
  }
  if (Math.hypot(dx, dy) < 0.5) return model
  const onExterior = wall.type === 'exterior' && contour.pointIds.includes(wall.endPointId)
  const moved = shiftEnd(model, wall, contour, dx, dy, straight && onExterior)
  return accept(model, moved)
}

export function setWallAngle(model: HouseModel, wallId: string, angleDeg: number): HouseModel {
  if (!Number.isFinite(angleDeg)) return model
  const wall = model.walls.find((item) => item.id === wallId)
  if (!wall) return model
  const start = pointOf(model, wall.startPointId)
  const end = pointOf(model, wall.endPointId)
  const length = spanMm(start, end)
  const target = pointAt(start, angleDeg, length)
  return movePoint(model, wall.endPointId, target.xMm, target.yMm)
}

export function setWallFace(model: HouseModel, wallId: string, type: WallFace): { model: HouseModel; error?: string } {
  const wall = model.walls.find((item) => item.id === wallId)
  if (!wall) return { model, error: 'Стена не найдена.' }
  const contour = exteriorContour(model)
  const onRing = contour?.pointIds.includes(wall.startPointId) && contour.pointIds.includes(wall.endPointId)
  if (type === 'interior' && onRing && wall.type === 'exterior') {
    return { model, error: 'Стена наружного контура остаётся наружной. Внутреннюю стену проводят между точками отдельно.' }
  }
  return {
    model: {
      ...model,
      walls: model.walls.map((item) => (item.id === wallId ? { ...item, type } : item)),
    },
  }
}

export function setWallThickness(model: HouseModel, wallId: string, thicknessMm: number): HouseModel {
  if (!Number.isFinite(thicknessMm) || thicknessMm < 50 || thicknessMm > 1000) return model
  return {
    ...model,
    walls: model.walls.map((wall) => (wall.id === wallId ? { ...wall, thicknessMm } : wall)),
  }
}

export function setWallHeight(model: HouseModel, wallId: string, heightMm: number): HouseModel {
  if (!Number.isFinite(heightMm) || heightMm < 1000 || heightMm > 12000) return model
  return {
    ...model,
    walls: model.walls.map((wall) => (wall.id === wallId ? { ...wall, heightMm } : wall)),
  }
}

export function deleteWall(model: HouseModel, wallId: string): { model: HouseModel; error?: string } {
  const wall = model.walls.find((item) => item.id === wallId)
  if (!wall) return { model, error: 'Стена не найдена.' }
  const contour = exteriorContour(model)
  const onRing =
    wall.type === 'exterior' &&
    contour != null &&
    contour.pointIds.includes(wall.startPointId) &&
    contour.pointIds.includes(wall.endPointId)
  if (onRing && contour) {
    if (contour.pointIds.length <= 3) return { model, error: 'Наружный контур должен иметь минимум 3 стены.' }
    const startIndex = contour.pointIds.indexOf(wall.startPointId)
    const previousId = contour.pointIds[(startIndex - 1 + contour.pointIds.length) % contour.pointIds.length]
    const previous = model.walls.find(
      (item) => item.type === 'exterior' && item.endPointId === wall.startPointId && item.startPointId === previousId,
    )
    if (!previous) return { model, error: 'Не найдена предыдущая стена контура.' }
    if (wallsUsing(model, wall.startPointId).length > 2) {
      return { model, error: 'Точку держит другая стена. Сначала уберите её.' }
    }
    const pointIds = contour.pointIds.filter((id) => id !== wall.startPointId)
    const next: HouseModel = {
      ...model,
      walls: model.walls
        .filter((item) => item.id !== wallId)
        .map((item) => (item.id === previous.id ? { ...item, endPointId: wall.endPointId } : item)),
      points: model.points.filter((point) => point.id !== wall.startPointId),
      contours: model.contours.map((item) => (item.id === contour.id ? { ...item, pointIds } : item)),
    }
    const errors = validateContour(next, contour.id)
    if (errors.length > 0) return { model, error: errors[0] }
    return { model: next }
  }
  const next: HouseModel = { ...model, walls: model.walls.filter((item) => item.id !== wallId) }
  return { model: dropLoosePoints(next) }
}

export function getWallLength(model: HouseModel, wallId: string): number {
  const wall = model.walls.find((item) => item.id === wallId)
  if (!wall) return 0
  return spanMm(pointOf(model, wall.startPointId), pointOf(model, wall.endPointId))
}

export function getWallAngle(model: HouseModel, wallId: string): number {
  const wall = model.walls.find((item) => item.id === wallId)
  if (!wall) return 0
  return bearingDeg(pointOf(model, wall.startPointId), pointOf(model, wall.endPointId))
}

export function getPolygonArea(points: MmPoint[]): number {
  return polygonAreaMm2(points)
}

export function getContourOrientation(model: HouseModel, contourId: string): 'ccw' | 'cw' | null {
  const points = ringPoints(model, contourId)
  if (points.length < 3) return null
  return ringOrientation(points)
}

export function exteriorContour(model: HouseModel): BuildingContour | null {
  return model.contours.find((contour) => contour.closed && contour.pointIds.length >= 3) ?? null
}

export function exteriorWalls(model: HouseModel): HouseWall[] {
  const contour = exteriorContour(model)
  if (!contour) return []
  const walls: HouseWall[] = []
  for (let i = 0; i < contour.pointIds.length; i++) {
    const start = contour.pointIds[i]
    const end = contour.pointIds[(i + 1) % contour.pointIds.length]
    const wall = model.walls.find((item) => item.startPointId === start && item.endPointId === end)
    if (wall) walls.push(wall)
  }
  return walls
}

export function interiorWalls(model: HouseModel): HouseWall[] {
  const ring = new Set(exteriorWalls(model).map((wall) => wall.id))
  return model.walls.filter((wall) => wall.type === 'interior' || !ring.has(wall.id))
}

export function contourCorners(model: HouseModel): PlanCorner[] {
  const contour = exteriorContour(model)
  if (!contour) return []
  const area = signedAreaMm(ringPoints(model, contour.id))
  return contour.pointIds.map((pointId, index) => {
    const point = pointOf(model, pointId)
    const n = contour.pointIds.length
    const prevId = contour.pointIds[(index - 1 + n) % n]
    const nextId = contour.pointIds[(index + 1) % n]
    const prevWall = model.walls.find((wall) => wall.startPointId === prevId && wall.endPointId === pointId)
    const nextWall = model.walls.find((wall) => wall.startPointId === pointId && wall.endPointId === nextId)
    const interior = n >= 3 ? interiorAt(pointOf(model, prevId), point, pointOf(model, nextId), area) : null
    return {
      pointId,
      xMm: point.xMm,
      yMm: point.yMm,
      interiorDeg: interior,
      exteriorDeg: interior == null ? null : 360 - interior,
      prevWallId: prevWall?.id ?? null,
      nextWallId: nextWall?.id ?? null,
    }
  })
}

/** Pixel ring for the existing roof solver. Interior walls are omitted. */
export function pointPx(model: HouseModel, pointId: string): Point | null {
  const point = model.points.find((item) => item.id === pointId)
  if (!point) return null
  return { x: (point.xMm / 1000) * PX_PER_METER, y: (point.yMm / 1000) * PX_PER_METER }
}

export function roofRingPx(model: HouseModel): Point[] {
  const contour = exteriorContour(model)
  if (!contour) return []
  return contour.pointIds.map((id) => {
    const point = pointOf(model, id)
    return { x: (point.xMm / 1000) * PX_PER_METER, y: (point.yMm / 1000) * PX_PER_METER }
  })
}

export function houseFromPixels(id: string, points: Point[], closed: boolean): HouseModel {
  let model = createHouse(id)
  const ids: string[] = []
  for (const point of points) {
    const made = createPoint(model, (point.x / PX_PER_METER) * 1000, (point.y / PX_PER_METER) * 1000)
    if ('error' in made) return model
    model = made.model
    ids.push(made.pointId)
  }
  if (!closed || ids.length < 3) return model
  const closedModel = closeContour(model, ids)
  return 'error' in closedModel ? model : closedModel.model
}

export function contourFromHouse(model: HouseModel): { id: string; points: Point[]; closed: boolean } | null {
  const points = roofRingPx(model)
  if (points.length < 3) return null
  return { id: model.id, points, closed: true }
}

export function wallSegments(model: HouseModel): WallSegment[] {
  return model.walls.map((wall) => ({
    id: wall.id.replace(/^W-/, 'S-'),
    wallId: wall.id,
    startPointId: wall.startPointId,
    endPointId: wall.endPointId,
    lengthMm: getWallLength(model, wall.id),
  }))
}

export function setRoofZone(
  model: HouseModel,
  zoneId: string,
  patch: Partial<Pick<RoofZone, 'roofType' | 'slopeDeg' | 'eaveMm' | 'gableWallIds' | 'ridgeDirection' | 'priority'>>,
): HouseModel {
  const zone = model.roofZones.find((item) => item.id === zoneId)
  if (!zone) return model
  const slopeDeg = patch.slopeDeg ?? zone.slopeDeg
  const eaveMm = patch.eaveMm ?? zone.eaveMm
  const priority = patch.priority ?? zone.priority
  if (!Number.isFinite(slopeDeg) || slopeDeg < 1 || slopeDeg > 89) return model
  if (!Number.isFinite(eaveMm) || eaveMm < 0 || eaveMm > 5000) return model
  if (!Number.isFinite(priority)) return model
  const gableWallIds = (patch.gableWallIds ?? zone.gableWallIds).filter((id) => model.walls.some((wall) => wall.id === id))
  return {
    ...model,
    roofZones: model.roofZones.map((item) =>
      item.id === zoneId
        ? {
            ...item,
            roofType: patch.roofType ?? item.roofType,
            slopeDeg,
            eaveMm,
            gableWallIds,
            ridgeDirection: patch.ridgeDirection ?? item.ridgeDirection,
            priority,
          }
        : item,
    ),
  }
}

export function defineBay(
  model: HouseModel,
  spec: {
    kind: BayKind
    wallIds: string[]
    projectionMm: number
    widthMm: number
    depthMm: number
    pitchDeg?: number
    eaveMm?: number
  },
): { model: HouseModel; bayId: string } | { model: HouseModel; error: string } {
  const host = model.volumes.find((volume) => volume.type === 'main')
  const contour = exteriorContour(model)
  if (!host || !contour) return { model, error: 'Сначала нужен основной объём.' }
  if (spec.wallIds.length === 0 || spec.wallIds.some((id) => !model.walls.some((wall) => wall.id === id))) {
    return { model, error: 'Эркер должен стоять на существующей стене.' }
  }
  if (![spec.projectionMm, spec.widthMm, spec.depthMm].every((value) => Number.isFinite(value) && value > 0)) {
    return { model, error: 'Размер эркера должен быть больше нуля.' }
  }
  const pitch = spec.pitchDeg ?? 30
  const eave = spec.eaveMm ?? 400
  if (!Number.isFinite(pitch) || pitch < 1 || pitch > 89 || !Number.isFinite(eave) || eave < 0) {
    return { model, error: 'Уклон или свес эркера задан неверно.' }
  }
  const volumeId = nextId(model.volumes, 'V')
  const zoneId = nextId(model.roofZones, 'Z')
  const bayId = nextId(model.bays, 'BAY')
  const volume: Volume = {
    id: volumeId,
    name: 'Эркер',
    type: 'bay',
    contourId: contour.id,
    levelId: host.levelId,
    elevationMm: host.elevationMm,
    wallHeightMm: host.wallHeightMm,
  }
  const zone: RoofZone = {
    id: zoneId,
    volumeId,
    contourId: contour.id,
    roofType: 'hip',
    slopeDeg: pitch,
    eaveMm: eave,
    gableWallIds: [],
    ridgeDirection: 'auto',
    priority: model.roofZones.length + 1,
  }
  const bay: Bay = {
    id: bayId,
    type: spec.kind,
    pointIds: [],
    wallIds: [...spec.wallIds],
    volumeId,
    contourId: contour.id,
    projectionMm: spec.projectionMm,
    widthMm: spec.widthMm,
    depthMm: spec.depthMm,
    roofZoneIds: [zoneId],
  }
  return {
    model: {
      ...model,
      volumes: [...model.volumes, volume],
      roofZones: [...model.roofZones, zone],
      bays: [...model.bays, bay],
    },
    bayId,
  }
}

export function defineAddition(
  model: HouseModel,
  spec: {
    parentVolumeId: string
    connectionWallIds: string[]
    pitchDeg?: number
    eaveMm?: number
  },
): { model: HouseModel; additionId: string } | { model: HouseModel; error: string } {
  const parent = model.volumes.find((volume) => volume.id === spec.parentVolumeId)
  const contour = exteriorContour(model)
  if (!parent || !contour) return { model, error: 'Пристройка крепится к существующему объёму.' }
  if (spec.connectionWallIds.length === 0 || spec.connectionWallIds.some((id) => !model.walls.some((wall) => wall.id === id))) {
    return { model, error: 'Пристройка должна примыкать к существующей стене.' }
  }
  const pitch = spec.pitchDeg ?? 30
  const eave = spec.eaveMm ?? 400
  if (!Number.isFinite(pitch) || pitch < 1 || pitch > 89 || !Number.isFinite(eave) || eave < 0) {
    return { model, error: 'Уклон или свес пристройки задан неверно.' }
  }
  const volumeId = nextId(model.volumes, 'V')
  const zoneId = nextId(model.roofZones, 'Z')
  const additionId = nextId(model.additions, 'ADD')
  const volume: Volume = {
    id: volumeId,
    name: 'Пристройка',
    type: 'addition',
    contourId: contour.id,
    levelId: parent.levelId,
    elevationMm: parent.elevationMm,
    wallHeightMm: parent.wallHeightMm,
  }
  const zone: RoofZone = {
    id: zoneId,
    volumeId,
    contourId: contour.id,
    roofType: 'hip',
    slopeDeg: pitch,
    eaveMm: eave,
    gableWallIds: [],
    ridgeDirection: 'auto',
    priority: model.roofZones.length + 1,
  }
  const addition: Addition = {
    id: additionId,
    parentVolumeId: parent.id,
    volumeId,
    contourId: contour.id,
    connectionWallIds: [...spec.connectionWallIds],
    roofZoneIds: [zoneId],
  }
  return {
    model: {
      ...model,
      volumes: [...model.volumes, volume],
      roofZones: [...model.roofZones, zone],
      additions: [...model.additions, addition],
    },
    additionId,
  }
}

function accept(previous: HouseModel, next: HouseModel): HouseModel {
  const contour = exteriorContour(next)
  if (!contour) return next
  return validateContour(next, contour.id).length === 0 ? next : previous
}

function shiftEnd(
  model: HouseModel,
  wall: HouseWall,
  contour: BuildingContour,
  dx: number,
  dy: number,
  alongGrid: boolean,
): HouseModel {
  const end = pointOf(model, wall.endPointId)
  const indexes = new Map(contour.pointIds.map((id, index) => [id, index]))
  const endIndex = indexes.get(wall.endPointId) ?? -1
  return {
    ...model,
    points: model.points.map((point) => {
      if (point.lockedX && dx !== 0) return point
      if (point.lockedY && dy !== 0) return point
      if (alongGrid) {
        const sameLine = Math.abs(dx) >= Math.abs(dy)
          ? Math.abs(point.xMm - end.xMm) <= STRAIGHT_MM
          : Math.abs(point.yMm - end.yMm) <= STRAIGHT_MM
        return sameLine ? { ...point, xMm: point.xMm + dx, yMm: point.yMm + dy } : point
      }
      const index = indexes.get(point.id)
      if (index == null || index === 0 || endIndex < 0 || index < endIndex) return point
      return { ...point, xMm: point.xMm + dx, yMm: point.yMm + dy }
    }),
  }
}

function replacePoint(model: HouseModel, pointId: string, patch: Pick<HousePoint, 'xMm' | 'yMm'>): HouseModel {
  return {
    ...model,
    points: model.points.map((point) => (point.id === pointId ? { ...point, ...patch } : point)),
  }
}

function dropLoosePoints(model: HouseModel): HouseModel {
  const used = new Set(model.walls.flatMap((wall) => [wall.startPointId, wall.endPointId]))
  for (const contour of model.contours) {
    for (const id of contour.pointIds) used.add(id)
  }
  return { ...model, points: model.points.filter((point) => used.has(point.id)) }
}

function wallsUsing(model: HouseModel, pointId: string): HouseWall[] {
  return model.walls.filter((wall) => wall.startPointId === pointId || wall.endPointId === pointId)
}

function ringPoints(model: HouseModel, contourId: string): MmPoint[] {
  const contour = model.contours.find((item) => item.id === contourId)
  if (!contour) return []
  return contour.pointIds.map((id) => pointOf(model, id))
}

function pointOf(model: HouseModel, pointId: string): MmPoint {
  const point = model.points.find((item) => item.id === pointId)
  return { xMm: point?.xMm ?? Number.NaN, yMm: point?.yMm ?? Number.NaN }
}

function interiorAt(prev: MmPoint, cur: MmPoint, next: MmPoint, area: number): number {
  const cross = (cur.xMm - prev.xMm) * (next.yMm - cur.yMm) - (cur.yMm - prev.yMm) * (next.xMm - cur.xMm)
  const dot = (cur.xMm - prev.xMm) * (next.xMm - cur.xMm) + (cur.yMm - prev.yMm) * (next.yMm - cur.yMm)
  let turn = Math.atan2(cross, dot)
  if (area < 0) turn = -turn
  let interior = Math.PI - turn
  if (interior <= 0) interior += Math.PI * 2
  if (interior > Math.PI * 2) interior -= Math.PI * 2
  return (interior * 180) / Math.PI
}

function nextId(items: { id: string }[], prefix: string): string {
  const used = new Set(items.map((item) => item.id))
  let n = 1
  while (used.has(`${prefix}-${String(n).padStart(2, '0')}`)) n += 1
  return `${prefix}-${String(n).padStart(2, '0')}`
}
