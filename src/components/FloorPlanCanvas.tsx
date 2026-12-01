import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type UIEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import type {
  Contour,
  FramingLayout,
  Point,
  ViewTransform,
  Wall,
  WallRef,
} from '../types'
import {
  CLOSE_SNAP_PX,
  MIN_WALL_PX,
  PX_PER_METER,
  ZOOM_STEP,
} from '../types'
import {
  createId,
  distance,
  findContourAtPoint,
  findWallAtPoint,
  formatMeters,
  getWalls,
  getWallsOutward,
  midpoint,
  orthoSnap,
} from '../utils/geometry'
import { beamIsShort } from '../utils/framing'
import { findMemberAt, hitRidgeHandle, type NodeShift, type RidgeEdit, type RidgeEndStretch, type RoofModel, type RoofNode } from '../utils/roof'
import { drawNodes, drawRoofIso, drawRoofPlan } from '../render/drawRoof'
import { screenToWorld, zoomAt } from '../utils/view'
import { snapMillimetres } from '../geometry/intersections'

/** Hit threshold for selecting a wall (screen px). */
const WALL_HIT_PX = 14

type FloorPlanCanvasProps = {
  contours: Contour[]
  selectedId: string | null
  selectedWall: WallRef | null
  gableWalls: number[]
  bayWalls: number[]
  ortho: boolean
  allowDraw: boolean
  framing: FramingLayout | null
  roof: RoofModel | null
  showIso: boolean
  selectedMemberId: string | null
  ridgeEdit: RidgeEdit | null
  nodes: RoofNode[]
  nodeShifts: NodeShift[]
  selectedNode: Point | null
  addMode: 'ridge' | 'rafter' | null
  view: ViewTransform
  drawingPoints: Point[]
  interiorSegments: Array<{ start: Point; end: Point }>
  cursor: Point | null
  onViewChange: (view: ViewTransform) => void
  onDrawingPointsChange: (points: Point[]) => void
  onCursorChange: (point: Point | null) => void
  onContoursChange: (contours: Contour[]) => void
  onSelect: (id: string | null) => void
  onSelectWall: (wall: WallRef | null) => void
  onSelectMember: (id: string | null) => void
  onRidgeEdit: (edit: RidgeEdit) => void
  selectedRidgeIndex: number
  onSelectRidge: (index: number) => void
  ridgeEnds: RidgeEndStretch[]
  onRidgeEnd: (index: number, end: 'a' | 'b', meters: number) => void
  onSelectNode: (node: Point | null) => void
  onNodeShift: (shift: NodeShift) => void
  onPlaceAt: (point: Point) => void
}

type DragMode =
  | null
  | { kind: 'pan'; lastX: number; lastY: number }
  | {
      kind: 'ridge-move'
      origin: Point
      base: RidgeEdit
    }
  | {
      kind: 'ridge-end'
      ridgeIndex: number
      end: 'a' | 'b'
      startExtra: number
      origin: Point
    }
  | {
      kind: 'ridge-rotate'
      startAngle: number
      startRotation: number
      ridgeIndex: number
    }
  | {
      kind: 'node-pending'
      anchorX: number
      anchorY: number
      startDx: number
      startDy: number
      origin: Point
      screenX: number
      screenY: number
    }
  | {
      kind: 'node-move'
      anchorX: number
      anchorY: number
      startDx: number
      startDy: number
      origin: Point
    }

export function FloorPlanCanvas({
  contours,
  selectedId,
  selectedWall,
  gableWalls,
  bayWalls,
  ortho,
  allowDraw,
  framing,
  roof,
  showIso,
  selectedMemberId,
  ridgeEdit,
  nodes,
  nodeShifts,
  selectedNode,
  addMode,
  view,
  drawingPoints,
  interiorSegments,
  cursor,
  onViewChange,
  onDrawingPointsChange,
  onCursorChange,
  onContoursChange,
  onSelect,
  onSelectWall,
  onSelectMember,
  onRidgeEdit,
  selectedRidgeIndex,
  onSelectRidge,
  ridgeEnds,
  onRidgeEnd,
  onSelectNode,
  onNodeShift,
  onPlaceAt,
}: FloorPlanCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const scrollXRef = useRef<HTMLDivElement>(null)
  const scrollYRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 560 })
  const [drag, setDrag] = useState<DragMode>(null)
  const spaceDown = useRef(false)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return

    const update = () => {
      const rect = el.getBoundingClientRect()
      setSize({
        w: Math.max(480, Math.floor(rect.width)),
        h: Math.max(420, Math.floor(rect.height)),
      })
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDown.current = true
        if (e.target === document.body || e.target === document.documentElement) {
          e.preventDefault()
        }
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceDown.current = false
    }
    window.addEventListener('keydown', onKeyDown, { passive: false })
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    canvas.width = size.w * dpr
    canvas.height = size.h * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    drawScene(
      ctx,
      size.w,
      size.h,
      contours,
      selectedId,
      selectedWall,
      gableWalls,
      bayWalls,
      framing,
      roof,
      showIso,
      selectedMemberId,
      drawingPoints,
      cursor,
      view,
      nodes,
      selectedNode,
      addMode,
      selectedRidgeIndex,
      interiorSegments,
    )
  }, [
    size,
    contours,
    selectedId,
    selectedWall,
    gableWalls,
    bayWalls,
    framing,
    roof,
    nodes,
    selectedNode,
    addMode,
    selectedRidgeIndex,
    showIso,
    selectedMemberId,
    drawingPoints,
    cursor,
    view,
    interiorSegments,
  ])

  const toScreen = (e: ReactPointerEvent | ReactWheelEvent): Point => {
    const canvas = canvasRef.current!
    const bounds = canvas.getBoundingClientRect()
    return {
      x: e.clientX - bounds.left,
      y: e.clientY - bounds.top,
    }
  }

  const toWorld = (e: ReactPointerEvent): Point =>
    screenToWorld(toScreen(e), view)

  const resolvePoint = (rawWorld: Point): Point => {
    const toMm = (point: Point) => ({
      xMm: (point.x / PX_PER_METER) * 1000,
      yMm: (point.y / PX_PER_METER) * 1000,
    })
    const anchors = [
      ...contours.flatMap((contour) => contour.points),
      ...drawingPoints.slice(0, -1),
      ...interiorSegments.flatMap((segment) => [segment.start, segment.end]),
    ]
    const segments: Array<[Point, Point]> = [
      ...contours.flatMap((contour) =>
        contour.points.map((point, index) => [point, contour.points[(index + 1) % contour.points.length]] as [Point, Point]),
      ),
      ...interiorSegments.map((segment) => [segment.start, segment.end] as [Point, Point]),
    ]
    const hit = snapMillimetres(
      toMm(rawWorld),
      anchors.map(toMm),
      segments.map(([a, b]) => [toMm(a), toMm(b)]),
      null,
      false,
      ((14 / view.zoom) / PX_PER_METER) * 1000,
    )
    if (hit) return { x: (hit.point.xMm / 1000) * PX_PER_METER, y: (hit.point.yMm / 1000) * PX_PER_METER }
    if (drawingPoints.length === 0 || !ortho) return rawWorld
    return orthoSnap(drawingPoints[drawingPoints.length - 1], rawWorld)
  }

  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    const anchor = toScreen(e)
    const factor = e.deltaY < 0 ? 1 + ZOOM_STEP * 0.7 : 1 - ZOOM_STEP * 0.7
    onViewChange(zoomAt(view, view.zoom * factor, anchor))
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (drag?.kind === 'pan') {
      const dx = e.clientX - drag.lastX
      const dy = e.clientY - drag.lastY
      onViewChange({
        ...view,
        panX: view.panX + dx,
        panY: view.panY + dy,
      })
      setDrag({ kind: 'pan', lastX: e.clientX, lastY: e.clientY })
      return
    }
    if (drag?.kind === 'ridge-move') {
      const world = toWorld(e)
      onRidgeEdit({
        ridgeIndex: drag.base.ridgeIndex,
        rotation: drag.base.rotation,
        lengthScale: drag.base.lengthScale ?? 1,
        dx: drag.base.dx + (world.x - drag.origin.x),
        dy: drag.base.dy + (world.y - drag.origin.y),
      })
      return
    }
    if (drag?.kind === 'node-pending') {
      if (Math.hypot(e.clientX - drag.screenX, e.clientY - drag.screenY) < 5) return
      const world = toWorld(e)
      const dx = drag.startDx + (world.x - drag.origin.x)
      const dy = drag.startDy + (world.y - drag.origin.y)
      setDrag({
        kind: 'node-move',
        anchorX: drag.anchorX,
        anchorY: drag.anchorY,
        startDx: drag.startDx,
        startDy: drag.startDy,
        origin: drag.origin,
      })
      onNodeShift({ x: drag.anchorX, y: drag.anchorY, dx, dy })
      onSelectNode({ x: drag.anchorX + dx, y: drag.anchorY + dy })
      return
    }
    if (drag?.kind === 'node-move') {
      const world = toWorld(e)
      const dx = drag.startDx + (world.x - drag.origin.x)
      const dy = drag.startDy + (world.y - drag.origin.y)
      onNodeShift({ x: drag.anchorX, y: drag.anchorY, dx, dy })
      onSelectNode({ x: drag.anchorX + dx, y: drag.anchorY + dy })
      return
    }
    if (drag?.kind === 'ridge-end' && roof?.ok) {
      const seg = roof.skeleton[drag.ridgeIndex]
      if (seg) {
        const len = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y)
        if (len > 1) {
          const world = toWorld(e)
          const along =
            ((world.x - drag.origin.x) * (seg.b.x - seg.a.x) +
              (world.y - drag.origin.y) * (seg.b.y - seg.a.y)) /
            len /
            PX_PER_METER
          const extra = drag.end === 'b' ? drag.startExtra + along : drag.startExtra - along
          onRidgeEnd(drag.ridgeIndex, drag.end, extra)
        }
      }
      return
    }
    if (drag?.kind === 'ridge-rotate' && roof?.ok) {
      const seg = roof.skeleton[drag.ridgeIndex]
      if (seg) {
        const world = toWorld(e)
        const midX = (seg.a.x + seg.b.x) / 2
        const midY = (seg.a.y + seg.b.y) / 2
        const angle = Math.atan2(world.y - midY, world.x - midX)
        let delta = angle - drag.startAngle
        if (delta > Math.PI) delta -= Math.PI * 2
        if (delta < -Math.PI) delta += Math.PI * 2
        onRidgeEdit({
          ridgeIndex: drag.ridgeIndex,
          dx: ridgeEdit?.ridgeIndex === drag.ridgeIndex ? ridgeEdit.dx : 0,
          dy: ridgeEdit?.ridgeIndex === drag.ridgeIndex ? ridgeEdit.dy : 0,
          lengthScale:
            ridgeEdit?.ridgeIndex === drag.ridgeIndex ? ridgeEdit.lengthScale ?? 1 : 1,
          rotation: drag.startRotation + delta,
        })
      }
      return
    }
    onCursorChange(resolvePoint(toWorld(e)))
  }

  const onPointerLeave = () => {
    if (!drag) onCursorChange(null)
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (drag?.kind === 'node-pending') {
      onSelectNode({ x: drag.origin.x, y: drag.origin.y })
    }
    if (drag) {
      setDrag(null)
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
    }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const wantsPan =
      e.button === 1 || e.button === 2 || (e.button === 0 && spaceDown.current)

    if (wantsPan) {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      setDrag({ kind: 'pan', lastX: e.clientX, lastY: e.clientY })
      return
    }

    if (e.button !== 0) return
    const raw = toWorld(e)

    if (drawingPoints.length === 0) {
      if (roof?.ok) {
        const endHit = hitRidgeHandle(raw, roof, 0, 16 / view.zoom)
        if (endHit?.part === 'end' && endHit.end) {
          const stretch = ridgeEnds.find((item) => item.index === endHit.ridgeIndex)
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrag({
            kind: 'ridge-end',
            ridgeIndex: endHit.ridgeIndex,
            end: endHit.end,
            startExtra: endHit.end === 'a' ? (stretch?.endA ?? 0) : (stretch?.endB ?? 0),
            origin: raw,
          })
          onSelectRidge(endHit.ridgeIndex)
          return
        }
        const nodeHit = hitNode(raw, nodes, 14 / view.zoom)
        if (addMode && selectedNode) {
          const onSelected =
            nodeHit != null && Math.hypot(nodeHit.x - selectedNode.x, nodeHit.y - selectedNode.y) < 8
          if (!onSelected) {
            onPlaceAt(nodeHit ? { x: nodeHit.x, y: nodeHit.y } : raw)
            return
          }
        }
        if (nodeHit) {
          const existing = nodeShifts.find(
            (shift) => Math.hypot(shift.x + shift.dx - nodeHit.x, shift.y + shift.dy - nodeHit.y) < 8,
          )
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrag({
            kind: 'node-pending',
            anchorX: existing?.x ?? nodeHit.x,
            anchorY: existing?.y ?? nodeHit.y,
            startDx: existing?.dx ?? 0,
            startDy: existing?.dy ?? 0,
            origin: { x: nodeHit.x, y: nodeHit.y },
            screenX: e.clientX,
            screenY: e.clientY,
          })
          return
        }
        const ridgeHit = hitRidgeHandle(raw, roof, 12 / view.zoom, 14 / view.zoom)
        if (ridgeHit) {
          const current: RidgeEdit =
            ridgeEdit?.ridgeIndex === ridgeHit.ridgeIndex
              ? ridgeEdit
              : { ridgeIndex: ridgeHit.ridgeIndex, dx: 0, dy: 0, rotation: 0, lengthScale: 1 }
          e.currentTarget.setPointerCapture(e.pointerId)
          if (ridgeHit.part === 'end') {
            const seg = roof.skeleton[ridgeHit.ridgeIndex]
            const midX = (seg.a.x + seg.b.x) / 2
            const midY = (seg.a.y + seg.b.y) / 2
            setDrag({
              kind: 'ridge-rotate',
              ridgeIndex: ridgeHit.ridgeIndex,
              startRotation: current.rotation,
              startAngle: Math.atan2(raw.y - midY, raw.x - midX),
            })
          } else {
            setDrag({
              kind: 'ridge-move',
              origin: raw,
              base: current,
            })
          }
          onSelectRidge(ridgeHit.ridgeIndex)
          const segNow = roof.skeleton[ridgeHit.ridgeIndex]
          const ridgeMember = roof.members.find(
            (member) =>
              member.type === 'ridge-board' &&
              Math.hypot(member.start.x - segNow.a.x, member.start.y - segNow.a.y) < 3 &&
              Math.hypot(member.end.x - segNow.b.x, member.end.y - segNow.b.y) < 3,
          )
          onSelectMember(ridgeMember?.id ?? null)
          return
        }

        const member = findMemberAt(raw, roof.members, 12 / view.zoom)
        if (member) {
          onSelectMember(member.id)
          return
        }
        onSelectMember(null)
      }

      const wallHit = findWallAtPoint(raw, contours, WALL_HIT_PX / view.zoom)
      if (wallHit) {
        onSelect(wallHit.contour.id)
        onSelectWall({
          contourId: wallHit.contour.id,
          wallIndex: wallHit.wall.index,
        })
        return
      }

      const hit = findContourAtPoint(raw, contours)
      if (hit) {
        onSelect(hit.id)
        onSelectWall(null)
        return
      }
      onSelect(null)
      onSelectWall(null)
      if (!allowDraw) return
    }

    if (!allowDraw && drawingPoints.length === 0) return

    const point = resolvePoint(raw)
    const closeWorld = CLOSE_SNAP_PX / view.zoom
    const minWallWorld = MIN_WALL_PX / view.zoom

    if (drawingPoints.length >= 3) {
      const first = drawingPoints[0]
      if (distance(point, first) <= closeWorld) {
        finishContour(drawingPoints)
        return
      }
    }

    if (drawingPoints.length > 0) {
      const last = drawingPoints[drawingPoints.length - 1]
      if (distance(point, last) < minWallWorld) return
    }

    onDrawingPointsChange([...drawingPoints, point])
  }

  const onDoubleClick = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    if (drawingPoints.length >= 3) finishContour(drawingPoints)
  }

  const finishContour = (points: Point[]) => {
    if (points.length < 3) return
    const contour: Contour = {
      id: createId(),
      points: [...points],
      closed: true,
    }
    onContoursChange([...contours, contour])
    onDrawingPointsChange([])
    onCursorChange(null)
    onSelect(contour.id)
    onSelectWall(null)
  }

  const closeWorld = CLOSE_SNAP_PX / view.zoom
  const isClosing =
    drawingPoints.length >= 3 &&
    cursor != null &&
    distance(cursor, drawingPoints[0]) <= closeWorld

  const sheet = useMemo(
    () => drawingSheet(contours, drawingPoints, framing, roof, size, view.zoom),
    [contours, drawingPoints, framing, roof, size, view.zoom],
  )

  useLayoutEffect(() => {
    const x = scrollXRef.current
    const y = scrollYRef.current
    if (!x || !y) return
    const left = -view.panX - sheet.minX * view.zoom
    const top = -view.panY - sheet.minY * view.zoom
    if (Math.abs(x.scrollLeft - left) > 1) x.scrollLeft = left
    if (Math.abs(y.scrollTop - top) > 1) y.scrollTop = top
  }, [sheet.minX, sheet.minY, view.panX, view.panY, view.zoom])

  const onScrollX = (event: UIEvent<HTMLDivElement>) => {
    const panX = -(sheet.minX * view.zoom + event.currentTarget.scrollLeft)
    if (Math.abs(panX - view.panX) < 0.5) return
    onViewChange({ ...view, panX })
  }

  const onScrollY = (event: UIEvent<HTMLDivElement>) => {
    const panY = -(sheet.minY * view.zoom + event.currentTarget.scrollTop)
    if (Math.abs(panY - view.panY) < 0.5) return
    onViewChange({ ...view, panY })
  }

  return (
    <div className="plan-board">
      <div className="canvas-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="floor-canvas"
        style={{ width: size.w, height: size.h }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
        onDoubleClick={onDoubleClick}
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
      />
      <div className="canvas-hint">
        {roof
          ? addMode === 'ridge'
            ? 'Клик — второй конец конька. К узлу прилипает.'
            : addMode === 'rafter'
              ? 'Клик — второй конец стропила. К узлу прилипает.'
              : 'Тяни конец конька, чтобы удлинить его. Второй конец остаётся. Узел сдвигается, если тянуть стык.'
          : !allowDraw && drawingPoints.length === 0
          ? 'Каркас: мауэрлат и балки · ползунки листают чертёж · колесо — масштаб'
          : drawingPoints.length === 0
            ? 'Клик по стене — выбор · ползунки листают чертёж · колесо — масштаб'
            : isClosing
              ? 'Клик по первой точке — замкнуть контур'
              : `Стена ${drawingPoints.length} · клик — угол · двойной клик — замкнуть`}
      </div>
    </div>
      <div
        ref={scrollYRef}
        className="plan-scroll plan-scroll-y"
        aria-label="Листать чертёж по вертикали"
        onScroll={onScrollY}
      >
        <div style={{ width: 1, height: sheet.contentH }} />
      </div>
      <div
        ref={scrollXRef}
        className="plan-scroll plan-scroll-x"
        aria-label="Листать чертёж по горизонтали"
        onScroll={onScrollX}
      >
        <div style={{ width: sheet.contentW, height: 1 }} />
      </div>
      <div className="plan-scroll-corner" />
    </div>
  )
}

function hitNode(point: Point, nodes: RoofNode[], radius: number): RoofNode | null {
  let best: RoofNode | null = null
  let bestD = radius
  for (const node of nodes) {
    const d = Math.hypot(node.x - point.x, node.y - point.y)
    if (d <= bestD) {
      best = node
      bestD = d
    }
  }
  return best
}

function includePoint(
  box: { minX: number; minY: number; maxX: number; maxY: number },
  point: Point,
) {
  box.minX = Math.min(box.minX, point.x)
  box.minY = Math.min(box.minY, point.y)
  box.maxX = Math.max(box.maxX, point.x)
  box.maxY = Math.max(box.maxY, point.y)
}

/** World sheet large enough to scroll the drawing to any edge of the canvas. */
function drawingSheet(
  contours: Contour[],
  drawingPoints: Point[],
  framing: FramingLayout | null,
  roof: RoofModel | null,
  size: { w: number; h: number },
  zoom: number,
) {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const contour of contours) {
    for (const point of contour.points) includePoint(box, point)
  }
  for (const point of drawingPoints) includePoint(box, point)
  if (framing) {
    for (const beam of framing.beams) {
      includePoint(box, beam.start)
      includePoint(box, beam.end)
    }
    for (const plate of framing.mauerlat) {
      includePoint(box, plate.start)
      includePoint(box, plate.end)
    }
  }
  if (roof?.ok) {
    for (const point of roof.walls) includePoint(box, point)
    for (const member of roof.members) {
      includePoint(box, member.start)
      includePoint(box, member.end)
    }
  }
  const padX = Math.max(size.w / zoom, 800)
  const padY = Math.max(size.h / zoom, 800)
  const empty = !Number.isFinite(box.minX)
  const minX = (empty ? 0 : box.minX) - padX
  const minY = (empty ? 0 : box.minY) - padY
  const maxX = (empty ? size.w / zoom : box.maxX) + padX
  const maxY = (empty ? size.h / zoom : box.maxY) + padY
  return {
    minX,
    minY,
    contentW: Math.max((maxX - minX) * zoom, size.w + 48),
    contentH: Math.max((maxY - minY) * zoom, size.h + 48),
  }
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  contours: Contour[],
  selectedId: string | null,
  selectedWall: WallRef | null,
  gableWalls: number[],
  bayWalls: number[],
  framing: FramingLayout | null,
  roof: RoofModel | null,
  showIso: boolean,
  selectedMemberId: string | null,
  drawingPoints: Point[],
  cursor: Point | null,
  view: ViewTransform,
  nodes: RoofNode[],
  selectedNode: Point | null,
  addMode: 'ridge' | 'rafter' | null,
  selectedRidgeIndex: number,
  interiorSegments: Array<{ start: Point; end: Point }> = [],
) {
  ctx.clearRect(0, 0, width, height)

  ctx.save()
  ctx.translate(view.panX, view.panY)
  ctx.scale(view.zoom, view.zoom)

  drawGrid(ctx, width, height, view)

  for (const contour of contours) {
    const wallIndex =
      selectedWall?.contourId === contour.id ? selectedWall.wallIndex : null
    drawContour(
      ctx,
      contour,
      contour.id === selectedId,
      wallIndex,
      view.zoom,
      Boolean(framing) || Boolean(roof),
      contour.id === selectedId ? gableWalls : [],
      contour.id === selectedId ? bayWalls : [],
    )
  }

  for (const segment of interiorSegments) {
    ctx.beginPath()
    ctx.setLineDash([6 / view.zoom, 5 / view.zoom])
    ctx.strokeStyle = '#3d6b8a'
    ctx.lineWidth = 1.5 / view.zoom
    ctx.moveTo(segment.start.x, segment.start.y)
    ctx.lineTo(segment.end.x, segment.end.y)
    ctx.stroke()
    ctx.setLineDash([])
  }

  if (framing) {
    drawFraming(ctx, framing, view.zoom)
  }

  if (roof?.ok) {
    drawRoofPlan(ctx, roof, view.zoom, selectedMemberId, selectedRidgeIndex)
    drawNodes(
      ctx,
      nodes,
      selectedNode,
      addMode && selectedNode && cursor ? { from: selectedNode, to: cursor } : null,
      view.zoom,
    )
  }

  if (drawingPoints.length > 0) {
    drawDraft(ctx, drawingPoints, cursor, view.zoom)
  }

  ctx.restore()

  if (roof?.ok && showIso) {
    drawRoofIso(ctx, roof, width, height)
  }
}

function drawFraming(
  ctx: CanvasRenderingContext2D,
  framing: FramingLayout,
  zoom: number,
) {
  ctx.save()

  // Mauerlat — timber plate on walls
  for (const seg of framing.mauerlat) {
    ctx.beginPath()
    ctx.strokeStyle = 'rgba(140, 78, 36, 0.55)'
    ctx.lineWidth = 10 / zoom
    ctx.lineCap = 'butt'
    ctx.lineJoin = 'miter'
    ctx.moveTo(seg.start.x, seg.start.y)
    ctx.lineTo(seg.end.x, seg.end.y)
    ctx.stroke()

    ctx.beginPath()
    ctx.strokeStyle = '#8C4E24'
    ctx.lineWidth = 4.5 / zoom
    ctx.moveTo(seg.start.x, seg.start.y)
    ctx.lineTo(seg.end.x, seg.end.y)
    ctx.stroke()
  }

  // Ceiling beams with overhang
  for (const beam of framing.beams) {
    if (beamIsShort(beam)) continue

    // Overhang tips (beyond walls) — lighter
    ctx.beginPath()
    ctx.strokeStyle = 'rgba(196, 140, 58, 0.55)'
    ctx.lineWidth = 3.2 / zoom
    ctx.lineCap = 'round'
    ctx.moveTo(beam.start.x, beam.start.y)
    ctx.lineTo(beam.end.x, beam.end.y)
    ctx.stroke()

    // Core span hint: slightly darker center portion approx via full line
    ctx.beginPath()
    ctx.strokeStyle = '#B8792E'
    ctx.lineWidth = 2.2 / zoom
    ctx.moveTo(beam.start.x, beam.start.y)
    ctx.lineTo(beam.end.x, beam.end.y)
    ctx.stroke()
  }

  // Legend ticks on first few beams only if many
  const labelEvery = framing.beams.length > 18 ? 3 : 1
  for (const beam of framing.beams) {
    if (beam.index % labelEvery !== 0) continue
    if (beamIsShort(beam)) continue
    const mid = midpoint(beam.start, beam.end)
    drawLabelBox(
      ctx,
      mid.x,
      mid.y - 10 / zoom,
      formatMeters(beam.lengthM),
      zoom,
      false,
    )
  }

  ctx.restore()
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  screenW: number,
  screenH: number,
  view: ViewTransform,
) {
  const step = PX_PER_METER
  const left = -view.panX / view.zoom
  const top = -view.panY / view.zoom
  const right = (screenW - view.panX) / view.zoom
  const bottom = (screenH - view.panY) / view.zoom

  const startX = Math.floor(left / step) * step
  const startY = Math.floor(top / step) * step

  ctx.save()
  ctx.strokeStyle = 'rgba(11, 61, 46, 0.08)'
  ctx.lineWidth = 1 / view.zoom

  for (let x = startX; x <= right; x += step) {
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, bottom)
    ctx.stroke()
  }
  for (let y = startY; y <= bottom; y += step) {
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
    ctx.stroke()
  }

  ctx.strokeStyle = 'rgba(11, 61, 46, 0.14)'
  const major = step * 5
  const startXM = Math.floor(left / major) * major
  const startYM = Math.floor(top / major) * major
  for (let x = startXM; x <= right; x += major) {
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, bottom)
    ctx.stroke()
  }
  for (let y = startYM; y <= bottom; y += major) {
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
    ctx.stroke()
  }
  ctx.restore()
}

function drawContour(
  ctx: CanvasRenderingContext2D,
  contour: Contour,
  selected: boolean,
  selectedWallIndex: number | null,
  zoom: number,
  framingMode: boolean,
  gableWalls: number[] = [],
  bayWalls: number[] = [],
) {
  if (contour.points.length < 2) return
  ctx.save()

  ctx.beginPath()
  contour.points.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  })
  if (contour.closed) ctx.closePath()

  if (contour.closed) {
    ctx.fillStyle = selected
      ? 'rgba(124, 184, 154, 0.16)'
      : 'rgba(232, 240, 234, 0.55)'
    ctx.fill()
  }

  ctx.strokeStyle = selected ? '#0B3D2E' : '#2F6B54'
  ctx.lineWidth = (selected ? 2.5 : 2) / zoom
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke()

  for (const p of contour.points) {
    ctx.beginPath()
    ctx.fillStyle = selected ? '#0B3D2E' : '#2F6B54'
    ctx.arc(p.x, p.y, (selected ? 4 : 3) / zoom, 0, Math.PI * 2)
    ctx.fill()
  }

  // In framing mode keep wall labels quieter unless a wall is selected
  const walls = contour.closed
    ? getWallsOutward(contour)
    : getWalls(contour)

  for (const wall of walls) {
    const isWallSelected = selectedWallIndex === wall.index
    if (isWallSelected) {
      drawSelectedWall(ctx, wall, zoom)
    } else if (!framingMode) {
      drawWallAnnotations(
        ctx,
        wall.center,
        wall.lengthM,
        wall.normal,
        selected,
        zoom,
      )
    }
    if (gableWalls.includes(wall.index)) {
      drawGableMark(ctx, wall, zoom)
    }
    if (bayWalls.includes(wall.index)) {
      drawBayMark(ctx, wall, zoom, gableWalls.includes(wall.index))
    }
  }

  ctx.restore()
}

/** Selected wall: full length at center + distances from both ends to center. */
function drawSelectedWall(
  ctx: CanvasRenderingContext2D,
  wall: Wall,
  zoom: number,
) {
  const { start, end, center, normal } = wall
  const lw = 3.5 / zoom

  // Highlight stroke
  ctx.beginPath()
  ctx.strokeStyle = '#0B3D2E'
  ctx.lineWidth = lw
  ctx.lineCap = 'round'
  ctx.moveTo(start.x, start.y)
  ctx.lineTo(end.x, end.y)
  ctx.stroke()

  // Soft outer glow line
  ctx.beginPath()
  ctx.strokeStyle = 'rgba(31, 122, 77, 0.35)'
  ctx.lineWidth = 8 / zoom
  ctx.moveTo(start.x, start.y)
  ctx.lineTo(end.x, end.y)
  ctx.stroke()

  // Dimension line offset along normal
  const dimOff = 22 / zoom
  const s = {
    x: start.x + normal.x * dimOff,
    y: start.y + normal.y * dimOff,
  }
  const c = {
    x: center.x + normal.x * dimOff,
    y: center.y + normal.y * dimOff,
  }
  const e = {
    x: end.x + normal.x * dimOff,
    y: end.y + normal.y * dimOff,
  }

  ctx.strokeStyle = '#0B3D2E'
  ctx.lineWidth = 1.25 / zoom

  // Extension ticks from wall to dim line
  for (const [a, b] of [
    [start, s],
    [center, c],
    [end, e],
  ] as const) {
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }

  // Two half segments
  ctx.beginPath()
  ctx.moveTo(s.x, s.y)
  ctx.lineTo(e.x, e.y)
  ctx.stroke()

  // End ticks perpendicular to wall
  const tx = (end.x - start.x) / (wall.lengthPx || 1)
  const ty = (end.y - start.y) / (wall.lengthPx || 1)
  const tick = 5 / zoom
  for (const p of [s, c, e]) {
    ctx.beginPath()
    ctx.moveTo(p.x - tx * tick, p.y - ty * tick)
    ctx.lineTo(p.x + tx * tick, p.y + ty * tick)
    ctx.stroke()
  }

  // Center marker on wall
  ctx.beginPath()
  ctx.fillStyle = '#0B3D2E'
  ctx.arc(center.x, center.y, 4.5 / zoom, 0, Math.PI * 2)
  ctx.fill()

  const midStart = midpoint(s, c)
  const midEnd = midpoint(c, e)
  const labelOff = 12 / zoom

  drawLabelBox(
    ctx,
    midStart.x + normal.x * labelOff,
    midStart.y + normal.y * labelOff,
    formatMeters(wall.toCenterFromStartM),
    zoom,
    true,
  )
  drawLabelBox(
    ctx,
    midEnd.x + normal.x * labelOff,
    midEnd.y + normal.y * labelOff,
    formatMeters(wall.toCenterFromEndM),
    zoom,
    true,
  )

  // Total length near center, slightly inward from half labels
  drawLabelBox(
    ctx,
    center.x - normal.x * (14 / zoom),
    center.y - normal.y * (14 / zoom),
    `всего ${formatMeters(wall.lengthM)}`,
    zoom,
    true,
  )
}

function drawDraft(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  cursor: Point | null,
  zoom: number,
) {
  ctx.save()
  const closeWorld = CLOSE_SNAP_PX / zoom
  const minWallWorld = MIN_WALL_PX / zoom

  ctx.beginPath()
  points.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  })
  ctx.strokeStyle = '#0B3D2E'
  ctx.lineWidth = 2.5 / zoom
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke()

  if (cursor && points.length > 0) {
    const last = points[points.length - 1]
    const closing = points.length >= 3 && distance(cursor, points[0]) <= closeWorld
    const end = closing ? points[0] : cursor

    ctx.beginPath()
    ctx.setLineDash([7 / zoom, 6 / zoom])
    ctx.strokeStyle = closing ? '#1F7A4D' : 'rgba(11, 61, 46, 0.65)'
    ctx.moveTo(last.x, last.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
    ctx.setLineDash([])

    if (!closing) {
      const draftWall = getWalls({
        id: 'draft',
        points: [last, end],
        closed: false,
      })[0]
      if (draftWall && draftWall.lengthPx >= minWallWorld) {
        const nx = -(end.y - last.y) / (draftWall.lengthPx || 1)
        const ny = (end.x - last.x) / (draftWall.lengthPx || 1)
        drawWallAnnotations(
          ctx,
          draftWall.center,
          draftWall.lengthM,
          { x: nx, y: ny },
          true,
          zoom,
        )
      }
    }

    if (closing) {
      ctx.beginPath()
      ctx.fillStyle = 'rgba(31, 122, 77, 0.2)'
      ctx.strokeStyle = '#1F7A4D'
      ctx.lineWidth = 2 / zoom
      ctx.arc(points[0].x, points[0].y, closeWorld, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }

  const done = getWalls({ id: 'draft', points, closed: false })
  for (const wall of done) {
    const len = wall.lengthPx || 1
    const nx = -(wall.end.y - wall.start.y) / len
    const ny = (wall.end.x - wall.start.x) / len
    drawWallAnnotations(
      ctx,
      wall.center,
      wall.lengthM,
      { x: nx, y: ny },
      true,
      zoom,
    )
  }

  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    ctx.beginPath()
    ctx.fillStyle = i === 0 ? '#1F7A4D' : '#0B3D2E'
    ctx.arc(p.x, p.y, (i === 0 ? 5 : 4) / zoom, 0, Math.PI * 2)
    ctx.fill()
    if (i === 0) {
      ctx.beginPath()
      ctx.strokeStyle = 'rgba(31, 122, 77, 0.45)'
      ctx.lineWidth = 1.5 / zoom
      ctx.arc(p.x, p.y, 9 / zoom, 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  ctx.restore()
}

function drawGableMark(
  ctx: CanvasRenderingContext2D,
  wall: Wall,
  zoom: number,
) {
  const { start, end, center, normal } = wall
  ctx.beginPath()
  ctx.strokeStyle = '#8A3B12'
  ctx.lineWidth = 4 / zoom
  ctx.lineCap = 'round'
  ctx.moveTo(start.x, start.y)
  ctx.lineTo(end.x, end.y)
  ctx.stroke()

  const tip = 16 / zoom
  const side = 8 / zoom
  const tx = -normal.y
  const ty = normal.x
  ctx.beginPath()
  ctx.fillStyle = '#8A3B12'
  ctx.moveTo(center.x - normal.x * tip, center.y - normal.y * tip)
  ctx.lineTo(center.x + tx * side, center.y + ty * side)
  ctx.lineTo(center.x - tx * side, center.y - ty * side)
  ctx.closePath()
  ctx.fill()

  drawLabelBox(
    ctx,
    center.x + normal.x * (40 / zoom),
    center.y + normal.y * (40 / zoom),
    'фронтон',
    zoom,
    true,
  )
}

function drawBayMark(
  ctx: CanvasRenderingContext2D,
  wall: Wall,
  zoom: number,
  share: boolean,
) {
  const { center, normal } = wall
  const gap = (share ? 72 : 40) / zoom
  drawLabelBox(ctx, center.x + normal.x * gap, center.y + normal.y * gap, 'эркер', zoom, true)
}

function drawWallAnnotations(
  ctx: CanvasRenderingContext2D,
  center: Point,
  lengthM: number,
  normal: Point,
  emphasize: boolean,
  zoom: number,
) {
  const offset = 16 / zoom
  const labelX = center.x + normal.x * offset
  const labelY = center.y + normal.y * offset

  ctx.beginPath()
  ctx.fillStyle = emphasize ? '#0B3D2E' : '#3D7A62'
  ctx.arc(center.x, center.y, (emphasize ? 4 : 3.2) / zoom, 0, Math.PI * 2)
  ctx.fill()

  ctx.beginPath()
  ctx.strokeStyle = emphasize
    ? 'rgba(11, 61, 46, 0.55)'
    : 'rgba(47, 107, 84, 0.45)'
  ctx.lineWidth = 1.25 / zoom
  const tick = 7 / zoom
  ctx.moveTo(center.x - normal.x * tick, center.y - normal.y * tick)
  ctx.lineTo(center.x + normal.x * tick, center.y + normal.y * tick)
  ctx.stroke()

  drawLabelBox(ctx, labelX, labelY, formatMeters(lengthM), zoom, emphasize)
}

function drawLabelBox(
  ctx: CanvasRenderingContext2D,
  labelX: number,
  labelY: number,
  text: string,
  zoom: number,
  emphasize: boolean,
) {
  const fontSize = 12 / zoom
  ctx.font = `600 ${fontSize}px "DM Sans", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const metrics = ctx.measureText(text)
  const padX = 6 / zoom
  const padY = 4 / zoom
  const textW = metrics.width
  const textH = 14 / zoom
  const boxX = labelX - textW / 2
  const boxY = labelY - textH / 2

  ctx.fillStyle = emphasize
    ? 'rgba(250, 252, 250, 0.96)'
    : 'rgba(250, 252, 250, 0.92)'
  ctx.strokeStyle = emphasize
    ? 'rgba(11, 61, 46, 0.28)'
    : 'rgba(11, 61, 46, 0.12)'
  ctx.lineWidth = 1 / zoom
  roundRect(
    ctx,
    boxX - padX,
    boxY - padY,
    textW + padX * 2,
    textH + padY * 2,
    4 / zoom,
  )
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#0B3D2E'
  ctx.fillText(text, labelX, labelY)
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}
