import type { BeamSegment, Point } from '../types'
import { PX_PER_METER } from '../types'
import { distance } from '../utils/geometry'
import {
  DRAW_BEAM_H,
  DRAW_PLATE_H,
  DRAW_WALL_H,
  RIDGE_TAG_LIFT,
  WALL_DIM_GAP,
  formatDeg,
  formatDim,
  numberedRidges,
  outwardNormal,
  ridgeSection,
  type DrawingSheet,
} from '../utils/drawing'
import {
  bindingDimensions,
  chainsFrom,
  elementGraph,
  type Dimension,
  type GraphElement,
  type RoofModel,
  type SkeletonKind,
  type TimberType,
} from '../utils/roof'

const INK = '#14281f'
const DIM = '#1e4a38'
const THIN = '#5d7268'

export function drawWallSheet(ctx: CanvasRenderingContext2D, roof: RoofModel, zoom: number) {
  drawAxes(ctx, roof.walls, zoom)
  drawWalls(ctx, roof.walls, zoom, 2.6)
  drawWallDims(ctx, roof, zoom)
  if (!roof.analysis.isRectangle) drawOverallDims(ctx, roof, zoom)
}

export function drawRoofSheet(
  ctx: CanvasRenderingContext2D,
  roof: RoofModel,
  zoom: number,
  selectedId: string | null = null,
) {
  const graph = elementGraph(roof)
  const selected = graph.elements.find((item) => item.id === selectedId) ?? null
  ctx.save()
  if (selected) ctx.globalAlpha = 0.32
  drawWalls(ctx, roof.walls, zoom, 2.2)
  drawRing(ctx, roof.eave, zoom, '#2f6b54', [5 / zoom, 4 / zoom], 1.3)
  drawSkeleton(ctx, roof, zoom)
  for (const gable of graph.elements) {
    if (gable.kind !== 'gable') continue
    const normal = outwardNormal(roof.walls, gable.sourceIndex)
    const mid = { x: (gable.a.x + gable.b.x) / 2, y: (gable.a.y + gable.b.y) / 2 }
    label(ctx, mid.x + normal.x * 28, mid.y + normal.y * 28, gable.mark, zoom, 12)
  }
  for (const dim of chainsFrom(roof, graph)) drawDimension(ctx, dim, zoom, DIM)
  ctx.restore()
  if (!selected) return
  drawPicked(ctx, roof, selected, zoom)
  for (const dim of bindingDimensions(graph, selected.id)) drawDimension(ctx, dim, zoom, '#C4552A')
}

export function drawRafterSheet(
  ctx: CanvasRenderingContext2D,
  roof: RoofModel,
  beams: BeamSegment[],
  marks: Map<string, string>,
  zoom: number,
) {
  drawWalls(ctx, roof.walls, zoom, 2.2)
  drawRing(ctx, roof.eave, zoom, '#7d9488', [4 / zoom, 3 / zoom], 1)
  for (const beam of beams) {
    stroke(ctx, beam.start, beam.end, '#c4a574', 1.3 / zoom)
  }
  const order: TimberType[] = [
    'mauerlat',
    'common-rafter',
    'jack-rafter',
    'verge-rafter',
    'hip-rafter',
    'valley-rafter',
    'ridge-board',
  ]
  const longest = new Map<string, { x: number; y: number; lengthM: number }>()
  for (const type of order) {
    for (const member of roof.members) {
      if (member.type !== type || member.lengthM < 0.05) continue
      stroke(ctx, member.start, member.end, memberInk(type), (type === 'ridge-board' ? 2.6 : 1.35) / zoom)
      const mark = marks.get(member.id)
      if (!mark) continue
      const prev = longest.get(mark)
      if (prev && prev.lengthM >= member.lengthM) continue
      const foot = member.z0 <= member.z1 ? member.start : member.end
      const head = foot === member.start ? member.end : member.start
      const along = member.type === 'ridge-board' || member.type === 'mauerlat' ? 0.5 : 0.62
      longest.set(mark, {
        x: foot.x + (head.x - foot.x) * along,
        y: foot.y + (head.y - foot.y) * along,
        lengthM: member.lengthM,
      })
    }
  }
  for (const [mark, at] of longest) label(ctx, at.x, at.y, mark, zoom, 11)
}

export function drawSectionSheet(
  ctx: CanvasRenderingContext2D,
  roof: RoofModel,
  ridgeIndex: number,
  eaveOverhangM: number,
  beamOverhangM: number,
  zoom: number,
) {
  const cut = ridgeSection(roof, ridgeIndex)
  if (!cut) return
  const bounds = boundsOf(roof.walls)
  const origin = {
    x: (bounds.minX + bounds.maxX) / 2 - 220,
    y: (bounds.minY + bounds.maxY) / 2 + 80,
  }
  const s = 70
  const x0 = origin.x
  const y0 = origin.y
  const wallW = 0.2 * s
  const wallH = DRAW_WALL_H * s
  const plate = DRAW_PLATE_H * s
  const beam = DRAW_BEAM_H * s
  const overhang = Math.max(eaveOverhangM, beamOverhangM) * s
  const run = Math.max(0.4, cut.runM) * s
  const rise = Math.max(0.2, cut.heightM) * s

  ctx.save()
  ctx.strokeStyle = INK
  ctx.fillStyle = '#e7efe9'
  ctx.lineWidth = 1.6 / zoom
  ctx.beginPath()
  ctx.rect(x0, y0 - wallH, wallW, wallH)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#8a4e28'
  ctx.fillRect(x0 - overhang, y0 - wallH - plate, wallW + overhang, plate)
  ctx.strokeRect(x0 - overhang, y0 - wallH - plate, wallW + overhang, plate)

  const beamY = y0 - wallH - plate - beam
  ctx.fillStyle = '#c4a574'
  ctx.fillRect(x0 - overhang, beamY, wallW + overhang + run * 0.15, beam)
  ctx.strokeRect(x0 - overhang, beamY, wallW + overhang + run * 0.15, beam)

  const foot = { x: x0 - overhang, y: beamY }
  const head = { x: foot.x + run, y: foot.y - rise }
  ctx.strokeStyle = '#5c4632'
  ctx.lineWidth = 3 / zoom
  ctx.beginPath()
  ctx.moveTo(foot.x, foot.y)
  ctx.lineTo(head.x, head.y)
  ctx.stroke()

  ctx.strokeStyle = '#0b3d2e'
  ctx.lineWidth = 4 / zoom
  ctx.beginPath()
  ctx.moveTo(head.x - 18, head.y)
  ctx.lineTo(head.x + 18, head.y)
  ctx.stroke()

  dimHorizontal(ctx, { x: x0, y: y0 + 18 }, { x: x0 - overhang, y: y0 + 18 }, formatDim(Math.max(eaveOverhangM, beamOverhangM)), zoom)
  dimVertical(ctx, { x: x0 + wallW + 16, y: y0 }, { x: x0 + wallW + 16, y: y0 - wallH }, formatDim(DRAW_WALL_H), zoom)
  dimVertical(
    ctx,
    { x: head.x + 28, y: beamY },
    { x: head.x + 28, y: head.y },
    formatDim(cut.heightM),
    zoom,
  )
  dimHorizontal(ctx, foot, { x: head.x, y: foot.y }, formatDim(cut.runM), zoom)
  label(ctx, (foot.x + head.x) / 2, (foot.y + head.y) / 2 - 16, formatDeg(cut.slopeDeg), zoom, 13)
  label(ctx, head.x, head.y - 16, `Конёк ${cut.n} · ${formatDim(cut.lengthM)}`, zoom, 13)
  label(ctx, x0 + wallW / 2, y0 + 36, 'стена', zoom, 12)
  if (cut.rafterM > 0) {
    label(ctx, (foot.x + head.x) / 2, (foot.y + head.y) / 2 + 18, `стропило ${formatDim(cut.rafterM)}`, zoom, 12)
  }
  ctx.restore()
}

function drawWalls(ctx: CanvasRenderingContext2D, poly: Point[], zoom: number, width: number) {
  if (poly.length < 2) return
  ctx.beginPath()
  poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
  ctx.closePath()
  ctx.strokeStyle = INK
  ctx.lineWidth = width / zoom
  ctx.setLineDash([])
  ctx.stroke()
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  poly: Point[],
  zoom: number,
  color: string,
  dash: number[],
  width: number,
) {
  if (poly.length < 2) return
  ctx.beginPath()
  poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
  ctx.closePath()
  ctx.strokeStyle = color
  ctx.lineWidth = width / zoom
  ctx.setLineDash(dash)
  ctx.stroke()
  ctx.setLineDash([])
}

function drawSkeleton(ctx: CanvasRenderingContext2D, roof: RoofModel, zoom: number) {
  const ridges = new Map(numberedRidges(roof).map((row) => [row.index, row.n]))
  roof.skeleton.forEach((seg, index) => {
    if (distance(seg.a, seg.b) < 8) return
    stroke(ctx, seg.a, seg.b, skeletonInk(seg.kind), (seg.kind === 'ridge' ? 2.8 : 1.8) / zoom)
    if (seg.kind !== 'ridge') return
    const n = ridges.get(index)
    if (n == null) return
    label(
      ctx,
      (seg.a.x + seg.b.x) / 2,
      (seg.a.y + seg.b.y) / 2 - RIDGE_TAG_LIFT / zoom,
      `К${n}`,
      zoom,
      13,
    )
  })
}

function drawWallDims(ctx: CanvasRenderingContext2D, roof: RoofModel, zoom: number) {
  const poly = roof.walls
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const n = outwardNormal(poly, i)
    dimAlong(
      ctx,
      a,
      b,
      { x: n.x * WALL_DIM_GAP, y: n.y * WALL_DIM_GAP },
      formatDim(distance(a, b) / PX_PER_METER),
      zoom,
    )
  }
}

function drawAxes(ctx: CanvasRenderingContext2D, poly: Point[], zoom: number) {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1
    const ux = dx / len
    const uy = dy / len
    const extra = 26
    ctx.save()
    ctx.strokeStyle = '#7d9488'
    ctx.lineWidth = 1 / zoom
    ctx.setLineDash([8 / zoom, 3 / zoom, 1.5 / zoom, 3 / zoom])
    ctx.beginPath()
    ctx.moveTo(a.x - ux * extra, a.y - uy * extra)
    ctx.lineTo(b.x + ux * extra, b.y + uy * extra)
    ctx.stroke()
    ctx.restore()
  }
}

function drawOverallDims(ctx: CanvasRenderingContext2D, roof: RoofModel, zoom: number) {
  const box = boundsOf(roof.walls)
  const gap = WALL_DIM_GAP + 56
  const widthM = (box.maxX - box.minX) / PX_PER_METER
  const heightM = (box.maxY - box.minY) / PX_PER_METER
  dimAlong(
    ctx,
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: 0, y: -gap },
    formatDim(widthM),
    zoom,
  )
  dimAlong(
    ctx,
    { x: box.minX, y: box.maxY },
    { x: box.maxX, y: box.maxY },
    { x: 0, y: gap },
    formatDim(widthM),
    zoom,
  )
  dimAlong(
    ctx,
    { x: box.minX, y: box.minY },
    { x: box.minX, y: box.maxY },
    { x: -gap, y: 0 },
    formatDim(heightM),
    zoom,
  )
  dimAlong(
    ctx,
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: gap, y: 0 },
    formatDim(heightM),
    zoom,
  )
}

function drawDimension(ctx: CanvasRenderingContext2D, dim: Dimension, zoom: number, color: string) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1 / zoom
  ctx.beginPath()
  ctx.moveTo(dim.from.x, dim.from.y)
  ctx.lineTo(dim.lineFrom.x, dim.lineFrom.y)
  ctx.moveTo(dim.to.x, dim.to.y)
  ctx.lineTo(dim.lineTo.x, dim.lineTo.y)
  ctx.moveTo(dim.lineFrom.x, dim.lineFrom.y)
  ctx.lineTo(dim.lineTo.x, dim.lineTo.y)
  ctx.stroke()
  tick(ctx, dim.lineFrom, dim.lineTo, zoom)
  tick(ctx, dim.lineTo, dim.lineFrom, zoom)
  labelAlong(
    ctx,
    (dim.lineFrom.x + dim.lineTo.x) / 2,
    (dim.lineFrom.y + dim.lineTo.y) / 2,
    `${dim.label} мм`,
    zoom,
    Math.atan2(dim.lineTo.y - dim.lineFrom.y, dim.lineTo.x - dim.lineFrom.x),
    color,
  )
  ctx.restore()
}

function drawPicked(ctx: CanvasRenderingContext2D, roof: RoofModel, element: GraphElement, zoom: number) {
  ctx.save()
  ctx.strokeStyle = '#C4552A'
  ctx.fillStyle = '#C4552A'
  ctx.lineWidth = 3.2 / zoom
  ctx.lineCap = 'round'
  if (element.kind === 'corner') {
    ctx.beginPath()
    ctx.arc(element.a.x, element.a.y, 6 / zoom, 0, Math.PI * 2)
    ctx.fill()
  } else if (element.kind === 'slope') {
    const face = roof.faces.find((item) => item.edgeIndex === element.sourceIndex)
    if (face && face.polygon.length > 2) {
      ctx.beginPath()
      face.polygon.forEach((point, index) => (index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)))
      ctx.closePath()
      ctx.fillStyle = 'rgba(196, 85, 42, 0.18)'
      ctx.fill()
      ctx.stroke()
    }
  } else {
    ctx.beginPath()
    ctx.moveTo(element.a.x, element.a.y)
    ctx.lineTo(element.b.x, element.b.y)
    ctx.stroke()
  }
  label(ctx, (element.a.x + element.b.x) / 2, (element.a.y + element.b.y) / 2 - 18 / zoom, element.mark, zoom, 13)
  ctx.restore()
}

function dimAlong(
  ctx: CanvasRenderingContext2D,
  a: Point,
  b: Point,
  offset: Point,
  text: string,
  zoom: number,
) {
  const a2 = { x: a.x + offset.x, y: a.y + offset.y }
  const b2 = { x: b.x + offset.x, y: b.y + offset.y }
  ctx.save()
  ctx.strokeStyle = DIM
  ctx.fillStyle = DIM
  ctx.lineWidth = 1 / zoom
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(a2.x, a2.y)
  ctx.moveTo(b.x, b.y)
  ctx.lineTo(b2.x, b2.y)
  ctx.moveTo(a2.x, a2.y)
  ctx.lineTo(b2.x, b2.y)
  ctx.stroke()
  tick(ctx, a2, b2, zoom)
  tick(ctx, b2, a2, zoom)
  labelAlong(ctx, (a2.x + b2.x) / 2, (a2.y + b2.y) / 2, text, zoom, Math.atan2(b2.y - a2.y, b2.x - a2.x))
  ctx.restore()
}

function labelAlong(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  zoom: number,
  angle: number,
  color: string = INK,
) {
  let rot = angle
  if (rot > Math.PI / 2 || rot < -Math.PI / 2) rot += Math.PI
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rot)
  ctx.font = `600 ${12 / zoom}px "DM Sans", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  const w = ctx.measureText(text).width
  const h = 16 / zoom
  ctx.fillStyle = 'rgba(251, 252, 250, 0.92)'
  ctx.fillRect(-w / 2 - 3 / zoom, -h, w + 6 / zoom, h)
  ctx.fillStyle = color
  ctx.fillText(text, 0, -2 / zoom)
  ctx.restore()
}

function dimHorizontal(ctx: CanvasRenderingContext2D, a: Point, b: Point, text: string, zoom: number) {
  dimAlong(ctx, a, b, { x: 0, y: 0 }, text, zoom)
}

function dimVertical(ctx: CanvasRenderingContext2D, a: Point, b: Point, text: string, zoom: number) {
  dimAlong(ctx, a, b, { x: 0, y: 0 }, text, zoom)
}

function tick(ctx: CanvasRenderingContext2D, at: Point, toward: Point, zoom: number) {
  const dx = toward.x - at.x
  const dy = toward.y - at.y
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len
  const ny = dx / len
  const s = 4 / zoom
  ctx.beginPath()
  ctx.moveTo(at.x - nx * s, at.y - ny * s)
  ctx.lineTo(at.x + nx * s, at.y + ny * s)
  ctx.stroke()
}

function stroke(ctx: CanvasRenderingContext2D, a: Point, b: Point, color: string, width: number) {
  ctx.beginPath()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
}

function label(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  zoom: number,
  size: number,
) {
  ctx.save()
  ctx.font = `600 ${size / zoom}px "DM Sans", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const w = ctx.measureText(text).width
  const h = (size + 4) / zoom
  ctx.fillStyle = 'rgba(251, 252, 250, 0.92)'
  ctx.fillRect(x - w / 2 - 3 / zoom, y - h / 2, w + 6 / zoom, h)
  ctx.fillStyle = INK
  ctx.fillText(text, x, y)
  ctx.restore()
}

function boundsOf(poly: Point[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of poly) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { minX, minY, maxX, maxY }
}

function skeletonInk(kind: SkeletonKind): string {
  if (kind === 'ridge') return '#0b3d2e'
  if (kind === 'hip') return '#1f6a45'
  if (kind === 'valley') return '#8a4036'
  return THIN
}

function memberInk(type: TimberType): string {
  if (type === 'ridge-board') return '#0b3d2e'
  if (type === 'hip-rafter') return '#1f6a45'
  if (type === 'valley-rafter') return '#8a4036'
  if (type === 'mauerlat') return '#8a4e28'
  return '#6a5038'
}

export function sheetTitle(sheet: DrawingSheet): string {
  if (sheet === 'walls') return 'План стен'
  if (sheet === 'plan') return 'План крыши'
  if (sheet === 'rafters') return 'План стропил'
  if (sheet === 'section') return 'Разрез'
  if (sheet === 'materials') return 'Материал'
  return 'Спецификация'
}
