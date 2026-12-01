import type { HouseModel } from '../model/HouseModel'
import { ringCrossesItself, type MmPoint } from './polygon'
import { spanMm } from './dimensions'

const MIN_WALL_MM = 1

export function validateContour(model: HouseModel, contourId: string): string[] {
  const errors: string[] = []
  const contour = model.contours.find((item) => item.id === contourId)
  if (!contour) return ['Контур не найден.']
  if (!contour.closed) errors.push('Контур должен быть замкнут.')
  if (contour.pointIds.length < 3) errors.push('Наружный контур должен иметь минимум 3 стены.')

  const points: MmPoint[] = []
  for (const pointId of contour.pointIds) {
    const point = model.points.find((item) => item.id === pointId)
    if (!point || !Number.isFinite(point.xMm) || !Number.isFinite(point.yMm)) {
      errors.push('Точка контура содержит недопустимые координаты.')
      continue
    }
    points.push(point)
  }
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    if (spanMm(a, b) < MIN_WALL_MM) errors.push('Стена не может иметь нулевую длину.')
    if (spanMm(a, b) < 1) errors.push('Подряд стоят две одинаковые точки.')
  }
  if (points.length >= 4 && ringCrossesItself(points)) errors.push('Контур пересекает сам себя.')

  for (const wall of model.walls) {
    if (wall.type !== 'exterior') continue
    const onRing =
      contour.pointIds.includes(wall.startPointId) && contour.pointIds.includes(wall.endPointId)
    if (!onRing) errors.push(`Наружная стена ${wall.id} не лежит на контуре.`)
  }
  return errors
}
