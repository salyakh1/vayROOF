import type { Point, ViewTransform } from '../types'
import { ZOOM_MAX, ZOOM_MIN } from '../types'

export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom))
}

export function screenToWorld(screen: Point, view: ViewTransform): Point {
  return {
    x: (screen.x - view.panX) / view.zoom,
    y: (screen.y - view.panY) / view.zoom,
  }
}

export function worldToScreen(world: Point, view: ViewTransform): Point {
  return {
    x: world.x * view.zoom + view.panX,
    y: world.y * view.zoom + view.panY,
  }
}

/** Zoom toward a screen anchor so that point stays under the cursor. */
export function zoomAt(
  view: ViewTransform,
  nextZoom: number,
  anchorScreen: Point,
): ViewTransform {
  const zoom = clampZoom(nextZoom)
  const world = screenToWorld(anchorScreen, view)
  return {
    zoom,
    panX: anchorScreen.x - world.x * zoom,
    panY: anchorScreen.y - world.y * zoom,
  }
}

export function defaultView(): ViewTransform {
  return { zoom: 1, panX: 0, panY: 0 }
}
