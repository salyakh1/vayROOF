import type { Point } from '../types'
import { formatMeters } from '../utils/geometry'
import type { RoofModel, RoofNode, TimberType } from '../utils/roof'

const FACE_COLORS = [
  'rgba(124, 184, 154, 0.22)',
  'rgba(212, 176, 122, 0.18)',
  'rgba(143, 174, 196, 0.18)',
  'rgba(196, 154, 140, 0.16)',
]

export function drawRoofPlan(
  ctx: CanvasRenderingContext2D,
  roof: RoofModel,
  zoom: number,
  selectedId: string | null,
  selectedRidgeIndex = -1,
) {
  if (!roof.ok) return
  ctx.save()

  for (const face of roof.faces) {
    const poly = face.polygon
    if (poly.length < 3) continue
    ctx.beginPath()
    poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
    ctx.closePath()
    ctx.fillStyle = FACE_COLORS[face.edgeIndex % FACE_COLORS.length]
    ctx.fill()
  }

  if (roof.eave.length > 2) {
    strokePoly(ctx, roof.eave, 'rgba(47, 107, 84, 0.45)', 1.25 / zoom, [5 / zoom, 4 / zoom])
  }

  for (const member of roof.members) {
    if (!isRafter(member.type)) continue
    const selected = member.id === selectedId
    ctx.beginPath()
    ctx.strokeStyle = selected ? '#0B3D2E' : rafterColor(member.type)
    ctx.lineWidth = (selected ? 3.2 : 1.35) / zoom
    ctx.lineCap = 'round'
    ctx.moveTo(member.start.x, member.start.y)
    ctx.lineTo(member.end.x, member.end.y)
    ctx.stroke()
  }

  roof.skeleton.forEach((seg, index) => {
    const marked = seg.kind === 'ridge' && index === selectedRidgeIndex
    ctx.beginPath()
    ctx.strokeStyle = marked ? '#C4552A' : skeletonColor(seg.kind)
    ctx.lineWidth = (marked ? 5 : seg.kind === 'ridge' ? 3.4 : 2.4) / zoom
    ctx.lineCap = 'round'
    ctx.setLineDash(seg.kind === 'verge' ? [4 / zoom, 3 / zoom] : [])
    ctx.moveTo(seg.a.x, seg.a.y)
    ctx.lineTo(seg.b.x, seg.b.y)
    ctx.stroke()
    ctx.setLineDash([])
  })

  for (const member of roof.members) {
    if (member.type !== 'mauerlat') continue
    ctx.beginPath()
    ctx.strokeStyle = member.id === selectedId ? '#5C2E12' : '#8C4E24'
    ctx.lineWidth = (member.id === selectedId ? 6 : 4) / zoom
    ctx.lineCap = 'butt'
    ctx.moveTo(member.start.x, member.start.y)
    ctx.lineTo(member.end.x, member.end.y)
    ctx.stroke()
  }

  let ridgeNo = 0
  roof.skeleton.forEach((seg, index) => {
    if (seg.kind !== 'ridge') return
    const dx = seg.b.x - seg.a.x
    const dy = seg.b.y - seg.a.y
    const span = Math.hypot(dx, dy)
    if (span < 8) return
    const mx = (seg.a.x + seg.b.x) / 2
    const my = (seg.a.y + seg.b.y) / 2
    drawHandle(ctx, seg.a, zoom, 'end')
    drawHandle(ctx, seg.b, zoom, 'end')
    drawHandle(ctx, { x: mx, y: my }, zoom, 'move')
    ridgeNo += 1
    drawTag(ctx, mx, my - 18 / zoom, `${ridgeNo} · ${formatMeters(seg.lengthM)}`, zoom)
    if (index === selectedRidgeIndex) {
      const ox = (-dy / span) * (22 / zoom)
      const oy = (dx / span) * (22 / zoom)
      drawTag(ctx, seg.a.x + ox, seg.a.y + oy, '1', zoom)
      drawTag(ctx, seg.b.x + ox, seg.b.y + oy, '2', zoom)
    }
  })

  if (selectedId) {
    const picked = roof.members.find((m) => m.id === selectedId)
    if (picked && isRafter(picked.type)) {
      drawTag(
        ctx,
        (picked.start.x + picked.end.x) / 2,
        (picked.start.y + picked.end.y) / 2 - 12 / zoom,
        formatMeters(picked.lengthM),
        zoom,
      )
    }
  }

  ctx.restore()
}

export function drawNodes(
  ctx: CanvasRenderingContext2D,
  nodes: RoofNode[],
  selected: Point | null,
  preview: { from: Point; to: Point } | null,
  zoom: number,
) {
  if (preview) {
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(preview.from.x, preview.from.y)
    ctx.lineTo(preview.to.x, preview.to.y)
    ctx.strokeStyle = '#C4552A'
    ctx.lineWidth = 2 / zoom
    ctx.setLineDash([6 / zoom, 4 / zoom])
    ctx.stroke()
    ctx.restore()
  }
  for (const node of nodes) {
    const picked =
      selected != null && Math.hypot(selected.x - node.x, selected.y - node.y) < 8
    const radius = (picked ? 8 : node.open ? 7 : 5) / zoom
    ctx.beginPath()
    ctx.arc(node.x, node.y, radius, 0, Math.PI * 2)
    ctx.fillStyle = picked ? '#F4FAF6' : node.open ? '#C4552A' : '#0B3D2E'
    ctx.strokeStyle = node.open || picked ? '#C4552A' : '#F4FAF6'
    ctx.lineWidth = 1.6 / zoom
    ctx.fill()
    ctx.stroke()
  }
}

export function drawRoofIso(
  ctx: CanvasRenderingContext2D,
  roof: RoofModel,
  screenW: number,
  screenH: number,
) {
  if (!roof.ok || roof.members.length === 0) return
  const pad = 12
  const boxW = Math.min(240, screenW * 0.34)
  const boxH = Math.min(170, screenH * 0.3)
  const x0 = screenW - boxW - 14
  const y0 = 14

  const projected = roof.members.map((m) => ({
    m,
    a: iso(m.start, m.z0),
    b: iso(m.end, m.z1),
  }))
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of projected) {
    for (const q of [p.a, p.b]) {
      minX = Math.min(minX, q.x)
      minY = Math.min(minY, q.y)
      maxX = Math.max(maxX, q.x)
      maxY = Math.max(maxY, q.y)
    }
  }
  const bw = Math.max(maxX - minX, 1)
  const bh = Math.max(maxY - minY, 1)
  const scale = Math.min((boxW - pad * 2) / bw, (boxH - pad * 2) / bh)

  ctx.save()
  ctx.fillStyle = 'rgba(250, 252, 250, 0.92)'
  ctx.strokeStyle = 'rgba(11, 61, 46, 0.16)'
  ctx.lineWidth = 1
  roundRect(ctx, x0, y0, boxW, boxH, 8)
  ctx.fill()
  ctx.stroke()

  ctx.beginPath()
  ctx.rect(x0, y0, boxW, boxH)
  ctx.clip()

  const map = (p: Point) => ({
    x: x0 + pad + (p.x - minX) * scale,
    y: y0 + pad + (p.y - minY) * scale,
  })

  for (const item of projected) {
    const a = map(item.a)
    const b = map(item.b)
    ctx.beginPath()
    ctx.strokeStyle = isoColor(item.m.type)
    ctx.lineWidth = item.m.type === 'mauerlat' || item.m.type === 'ridge-board' ? 2.2 : 1.1
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }

  ctx.restore()
  ctx.save()
  ctx.fillStyle = '#2F6B54'
  ctx.font = '600 11px "DM Sans", system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText('Изометрия', x0 + 8, y0 + 6)
  ctx.restore()
}

function iso(p: Point, z: number): Point {
  const c = Math.cos(Math.PI / 6)
  const s = Math.sin(Math.PI / 6)
  return {
    x: (p.x - p.y) * c,
    y: (p.x + p.y) * s - z,
  }
}

function isRafter(type: TimberType): boolean {
  return (
    type === 'common-rafter' ||
    type === 'jack-rafter' ||
    type === 'verge-rafter'
  )
}

function rafterColor(type: TimberType): string {
  if (type === 'jack-rafter') return 'rgba(140, 98, 48, 0.9)'
  if (type === 'verge-rafter') return '#6B4A2A'
  return 'rgba(92, 64, 32, 0.82)'
}

function skeletonColor(kind: string): string {
  if (kind === 'ridge') return '#0B3D2E'
  if (kind === 'valley') return '#8C3A32'
  if (kind === 'verge') return '#6B4A2A'
  return '#1F6B4A'
}

function isoColor(type: TimberType): string {
  if (type === 'ridge-board') return '#0B3D2E'
  if (type === 'hip-rafter') return '#1F6B4A'
  if (type === 'valley-rafter') return '#8C3A32'
  if (type === 'mauerlat') return '#8C4E24'
  if (type === 'jack-rafter') return '#A67C45'
  return '#6B4E2E'
}

function strokePoly(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  color: string,
  width: number,
  dash: number[],
) {
  ctx.beginPath()
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
  ctx.closePath()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.setLineDash(dash)
  ctx.stroke()
  ctx.setLineDash([])
}

function drawHandle(
  ctx: CanvasRenderingContext2D,
  p: Point,
  zoom: number,
  kind: 'end' | 'move',
) {
  const r = (kind === 'end' ? 7 : 5) / zoom
  ctx.beginPath()
  ctx.fillStyle = kind === 'end' ? '#F4FAF6' : '#0B3D2E'
  ctx.strokeStyle = '#0B3D2E'
  ctx.lineWidth = 1.6 / zoom
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

function drawTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  zoom: number,
) {
  ctx.save()
  ctx.font = `600 ${12 / zoom}px "DM Sans", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const w = ctx.measureText(text).width
  const h = 14 / zoom
  const pad = 4 / zoom
  ctx.fillStyle = 'rgba(250, 252, 250, 0.94)'
  ctx.strokeStyle = 'rgba(11, 61, 46, 0.18)'
  ctx.lineWidth = 1 / zoom
  roundRect(ctx, x - w / 2 - pad, y - h / 2 - pad, w + pad * 2, h + pad * 2, 3 / zoom)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#0B3D2E'
  ctx.fillText(text, x, y)
  ctx.restore()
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
