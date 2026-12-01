import type { Point } from '../../types'
import { PX_PER_METER } from '../../types'
import { distance, distanceToSegment, pointInPolygon } from '../geometry'
import type { Edge, PlanAnalysis, RafterHit, SkeletonEdge, SkeletonKind } from './types'
import { distToEdge, distanceToOutline, firstPlaneHit, isAdjacent, lerp, linePolygonTs, midpoint, pointOnLine, projectOnLine, rayOnSegment, sharedVertex } from './eave'

export type WaveNode = {
  x: number
  y: number
  time: number
  vx: number
  vy: number
  prev: WaveNode
  next: WaveNode
  inEdge: number
  outEdge: number
  reflex: boolean
  original: boolean
  dead: boolean
  /** Where an opposite wall already closed against this corner. */
  crash: { at: Point; edge: number } | null
}

/**
 * Equal-pitch hip roof: each wall moves inward at the same speed.
 * Hips and valleys are the paths of the corners; a ridge is where two slopes meet.
 */
export function straightSkeleton(
  points: Point[],
  edges: Edge[],
  analysis: PlanAnalysis,
  k: number,
  gableEdge: number | null = null,
): SkeletonEdge[] {
  if (points.length < 3) return []
  const reflexAt = new Set(
    analysis.corners.filter((c) => c.kind === 'reflex').map((c) => c.index),
  )
  const segments: SkeletonEdge[] = []
  const all: WaveNode[] = []

  const pushSeg = (
    kind: SkeletonKind,
    a: Point,
    b: Point,
    z0: number,
    z1: number,
    sites: [number, number],
  ) => {
    if (distance(a, b) < 2) return
    const duplicate = segments.some(
      (seg) =>
        seg.kind === kind &&
        ((distance(seg.a, a) < 2 && distance(seg.b, b) < 2) ||
          (distance(seg.a, b) < 2 && distance(seg.b, a) < 2)),
    )
    if (duplicate) return
    segments.push({
      kind,
      a,
      b,
      z0,
      z1,
      lengthM: Math.hypot(distance(a, b), z1 - z0) / PX_PER_METER,
      sites,
    })
  }

  const emitPath = (node: WaveNode, to: Point, time: number) => {
    const onGable =
      gableEdge != null && (node.inEdge === gableEdge || node.outEdge === gableEdge)
    const kind: SkeletonKind = onGable
      ? 'verge'
      : node.original
        ? node.reflex
          ? 'valley'
          : 'hip'
        : 'ridge'
    pushSeg(
      kind,
      { x: node.x, y: node.y },
      to,
      node.time * k,
      time * k,
      [node.inEdge, node.outEdge],
    )
  }

  const at = (node: WaveNode, time: number): Point => {
    const dt = time - node.time
    return { x: node.x + node.vx * dt, y: node.y + node.vy * dt }
  }

  const edgeSpeed = (index: number) => (index === gableEdge ? 0 : 1)

  const speedOf = (inEdge: number, outEdge: number): { x: number; y: number } | null => {
    const n1 = edges[inEdge]
    const n2 = edges[outEdge]
    const det = n1.nx * n2.ny - n1.ny * n2.nx
    if (Math.abs(det) < 1e-5) return null
    const s1 = edgeSpeed(inEdge)
    const s2 = edgeSpeed(outEdge)
    return {
      x: (s1 * n2.ny - s2 * n1.ny) / det,
      y: (s2 * n1.nx - s1 * n2.nx) / det,
    }
  }

  const nodes: WaveNode[] = points.map((p, i) => {
    const node = {
      x: p.x,
      y: p.y,
      time: 0,
      vx: 0,
      vy: 0,
      prev: null as unknown as WaveNode,
      next: null as unknown as WaveNode,
      inEdge: (i - 1 + points.length) % points.length,
      outEdge: i,
      reflex: reflexAt.has(i),
      original: true,
      dead: false,
      crash: null,
    }
    return node
  })
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].prev = nodes[(i - 1 + nodes.length) % nodes.length]
    nodes[i].next = nodes[(i + 1) % nodes.length]
    const vel = speedOf(nodes[i].inEdge, nodes[i].outEdge)
    if (vel) {
      nodes[i].vx = vel.x
      nodes[i].vy = vel.y
    } else {
      nodes[i].vx = edges[nodes[i].outEdge].nx
      nodes[i].vy = edges[nodes[i].outEdge].ny
    }
  }
  all.push(...nodes)

  const rebirth = (
    node: WaveNode,
    point: Point,
    time: number,
    inEdge: number,
    outEdge: number,
  ) => {
    emitPath(node, point, time)
    const vel = speedOf(inEdge, outEdge)
    node.x = point.x
    node.y = point.y
    node.time = time
    node.inEdge = inEdge
    node.outEdge = outEdge
    node.original = false
    node.reflex = false
    node.vx = vel ? vel.x : edges[outEdge].nx
    node.vy = vel ? vel.y : edges[outEdge].ny
  }

  const overlapOf = (
    a1: Point,
    a2: Point,
    b1: Point,
    b2: Point,
  ): { a: Point; b: Point } | null => {
    const adx = a2.x - a1.x
    const ady = a2.y - a1.y
    const alen = Math.hypot(adx, ady)
    const bdx = b2.x - b1.x
    const bdy = b2.y - b1.y
    const blen = Math.hypot(bdx, bdy)
    if (alen < 1 && blen < 1) return null
    const ux = alen >= blen ? adx / (alen || 1) : bdx / (blen || 1)
    const uy = alen >= blen ? ady / (alen || 1) : bdy / (blen || 1)
    const proj = (p: Point) => p.x * ux + p.y * uy
    const origin = alen >= 1 ? a1 : b1
    const off = (p: Point) => Math.abs((p.x - origin.x) * uy - (p.y - origin.y) * ux)
    if (off(a1) > 2.5 || off(a2) > 2.5 || off(b1) > 2.5 || off(b2) > 2.5) return null
    const lo = Math.max(Math.min(proj(a1), proj(a2)), Math.min(proj(b1), proj(b2)))
    const hi = Math.min(Math.max(proj(a1), proj(a2)), Math.max(proj(b1), proj(b2)))
    if (hi - lo < 2) return null
    const base = proj(origin)
    const pointAt = (s: number): Point => ({
      x: origin.x + ux * (s - base),
      y: origin.y + uy * (s - base),
    })
    return { a: pointAt(lo), b: pointAt(hi) }
  }

  const finish = (node: WaveNode, point: Point, time: number) => {
    if (node.dead) return
    emitPath(node, point, time)
    node.dead = true
    if (node.crash && distance(node.crash.at, point) >= 3) {
      pushSeg('ridge', node.crash.at, point, time * k, time * k, [
        node.outEdge,
        node.crash.edge,
      ])
    }
  }

  const applyOpposing = (a: WaveNode, b: WaveNode, time: number) => {
    const meet = at(a, time)
    finish(a, meet, time)
    finish(b, meet, time)
    const prev = a.prev
    const next = b.next
    const p = at(prev, time)
    const q = at(next, time)
    const span = overlapOf(p, meet, meet, q)
    if (span) {
      pushSeg('ridge', span.a, span.b, time * k, time * k, [a.inEdge, b.outEdge])
    }
    if (distance(p, q) < 3) {
      const before = prev.prev
      const after = next.next
      if (prev !== a && prev !== b) finish(prev, p, time)
      if (next !== a && next !== b && next !== prev) finish(next, q, time)
      if (!span && distance(meet, p) >= 3) {
        pushSeg('ridge', meet, p, time * k, time * k, [a.inEdge, b.outEdge])
      }
      if (
        !before.dead &&
        !after.dead &&
        before !== after &&
        before !== next &&
        after !== prev &&
        before !== a &&
        before !== b &&
        after !== a &&
        after !== b
      ) {
        before.crash = { at: p, edge: after.inEdge }
        after.crash = { at: q, edge: before.outEdge }
        before.next = after
        after.prev = before
      }
      return
    }
    if (!span) return
    const nearP = distance(p, span.a) < distance(p, span.b) ? span.a : span.b
    if (distance(p, nearP) > 3 && !next.dead) {
      rebirth(next, nearP, time, a.inEdge, next.outEdge)
      prev.next = next
      next.prev = prev
      return
    }
    const nearQ = distance(q, span.a) < distance(q, span.b) ? span.a : span.b
    if (distance(q, nearQ) > 3 && !prev.dead) {
      rebirth(prev, nearQ, time, prev.inEdge, b.outEdge)
      prev.next = next
      next.prev = prev
    }
  }

  const applyCorner = (a: WaveNode, b: WaveNode, time: number) => {
    const meet = at(a, time)
    emitPath(a, meet, time)
    emitPath(b, meet, time)
    a.dead = true
    b.dead = true
    const vel = speedOf(a.inEdge, b.outEdge)
    if (!vel) return
    const born: WaveNode = {
      x: meet.x,
      y: meet.y,
      time,
      vx: vel.x,
      vy: vel.y,
      prev: a.prev,
      next: b.next,
      inEdge: a.inEdge,
      outEdge: b.outEdge,
      reflex: false,
      original: false,
      dead: false,
      crash: null,
    }
    a.prev.next = born
    b.next.prev = born
    all.push(born)
  }

  const edgeTime = (a: WaveNode, b: WaveNode): number | null => {
    if (a.dead || b.dead || a.next !== b) return null
    const ax = a.vx - b.vx
    const ay = a.vy - b.vy
    const scale = ax * ax + ay * ay
    if (scale < 1e-8) return null
    const bx = b.x - b.vx * b.time - (a.x - a.vx * a.time)
    const by = b.y - b.vy * b.time - (a.y - a.vy * a.time)
    const time = (ax * bx + ay * by) / scale
    if (time <= Math.max(a.time, b.time) + 1e-3) return null
    if (Math.hypot(ax * time - bx, ay * time - by) > 1.5) return null
    return time
  }

  const live = (): WaveNode[] => {
    const seen = new Set<WaveNode>()
    const loops: WaveNode[] = []
    for (const seed of all) {
      if (seed.dead || seen.has(seed)) continue
      let cursor = seed
      let guard = 0
      let closed = false
      do {
        if (cursor.dead || seen.has(cursor)) break
        seen.add(cursor)
        cursor = cursor.next
        guard++
        if (cursor === seed) closed = true
      } while (!closed && guard < 300)
      if (closed) loops.push(seed)
    }
    return loops
  }

  const born = (point: Point, time: number, inEdge: number, outEdge: number): WaveNode => {
    const vel = speedOf(inEdge, outEdge)
    const node: WaveNode = {
      x: point.x,
      y: point.y,
      time,
      vx: vel ? vel.x : edges[outEdge].nx,
      vy: vel ? vel.y : edges[outEdge].ny,
      prev: null as unknown as WaveNode,
      next: null as unknown as WaveNode,
      inEdge,
      outEdge,
      reflex: false,
      original: false,
      dead: false,
      crash: null,
    }
    all.push(node)
    return node
  }

  /**
   * A reflex corner that runs parallel to its neighbour never meets it.
   * It hits the opposite eave instead, and that hit is the valley.
   */
  const splitHit = (
    reflex: WaveNode,
    edgeStart: WaveNode,
  ): { time: number; hit: Point } | null => {
    if (edgeStart === reflex || edgeStart === reflex.prev || edgeStart.next === reflex) return null
    const edge = edges[edgeStart.outEdge]
    if (!edge || edge.index === reflex.inEdge || edge.index === reflex.outEdge) return null
    const closing = reflex.vx * edge.nx + reflex.vy * edge.ny
    const approach = edgeSpeed(edge.index) - closing
    if (approach < 0.08) return null
    const dist0 = distToEdge(edge, reflex)
    if (dist0 < 4) return null
    const time = (dist0 - reflex.time * closing) / approach
    if (time < reflex.time + 0.5) return null
    if (time + 0.01 < edgeStart.time || time + 0.01 < edgeStart.next.time) return null
    const hit = at(reflex, time)
    const left = at(edgeStart, time)
    const right = at(edgeStart.next, time)
    const span = distance(left, right)
    if (span < 4) return null
    const along =
      ((hit.x - left.x) * (right.x - left.x) + (hit.y - left.y) * (right.y - left.y)) / (span * span)
    if (along < 0.04 || along > 0.96) return null
    if (distanceToSegment(hit, left, right) > 3) return null
    if (!pointInPolygon(hit, points) && distanceToOutline(hit, points) > 3) return null
    return { time, hit }
  }

  const applySplit = (reflex: WaveNode, edgeStart: WaveNode, time: number, hit: Point) => {
    const prev = reflex.prev
    const next = reflex.next
    const edgeEnd = edgeStart.next
    emitPath(reflex, hit, time)
    reflex.dead = true
    const down = born(hit, time, edgeStart.outEdge, reflex.outEdge)
    const up = born(hit, time, reflex.inEdge, edgeStart.outEdge)
    edgeStart.next = down
    down.prev = edgeStart
    down.next = next
    next.prev = down
    prev.next = up
    up.prev = prev
    up.next = edgeEnd
    edgeEnd.prev = up
  }

  for (let step = 0; step < 80; step++) {
    const loops = live()
    if (loops.length === 0) break
    let best: { time: number; a: WaveNode; b: WaveNode } | null = null
    let split: { time: number; reflex: WaveNode; edgeStart: WaveNode; hit: Point } | null = null
    for (const seed of loops) {
      let cursor = seed
      do {
        const time = edgeTime(cursor, cursor.next)
        if (time != null && (!best || time < best.time)) {
          best = { time, a: cursor, b: cursor.next }
        }
        if (cursor.reflex && !cursor.dead) {
          let edgeCursor = seed
          do {
            const hit = splitHit(cursor, edgeCursor)
            if (hit && (!split || hit.time < split.time)) {
              split = { time: hit.time, reflex: cursor, edgeStart: edgeCursor, hit: hit.hit }
            }
            edgeCursor = edgeCursor.next
          } while (edgeCursor !== seed)
        }
        cursor = cursor.next
      } while (cursor !== seed)
    }
    if (split && (!best || split.time < best.time - 0.25)) {
      applySplit(split.reflex, split.edgeStart, split.time, split.hit)
      continue
    }
    if (!best) break
    const n1 = edges[best.a.inEdge]
    const n2 = edges[best.b.outEdge]
    const det = n1.nx * n2.ny - n1.ny * n2.nx
    if (Math.abs(det) < 1e-4) applyOpposing(best.a, best.b, best.time)
    else applyCorner(best.a, best.b, best.time)
  }

  return mergeCollinear(segments)
}

/**
 * A bay ridge and the main ridge meet at one point.
 * A connector shorter than a ridge board is not a separate member:
 * both ridges, the valley and the hip are cut into that one node.
 */
export function tieRidgeJoints(skeleton: SkeletonEdge[]): SkeletonEdge[] {
  const maxStub = 0.35 * PX_PER_METER
  const segs = skeleton.map((seg) => ({
    ...seg,
    a: { ...seg.a },
    b: { ...seg.b },
    sites: [seg.sites[0], seg.sites[1]] as [number, number],
  }))
  const drop = new Set<SkeletonEdge>()

  for (const stub of segs) {
    if (drop.has(stub) || stub.kind !== 'ridge') continue
    if (distance(stub.a, stub.b) < 2 || distance(stub.a, stub.b) > maxStub) continue
    const ridges = segs.filter(
      (seg) =>
        seg !== stub &&
        !drop.has(seg) &&
        seg.kind === 'ridge' &&
        distance(seg.a, seg.b) > maxStub,
    )
    const alongA = ridges.find((seg) => endNear(seg, stub.a))
    const alongB = ridges.find((seg) => endNear(seg, stub.b))
    if (!alongA || !alongB || alongA === alongB) continue
    const joint = lineCross(alongA, alongB)
    if (!joint) continue
    if (distance(joint, stub.a) > maxStub || distance(joint, stub.b) > maxStub) continue
    for (const seg of segs) {
      if (seg === stub || drop.has(seg)) continue
      moveEnd(seg, stub.a, joint)
      moveEnd(seg, stub.b, joint)
    }
    drop.add(stub)
  }

  return segs.filter((seg) => !drop.has(seg) && distance(seg.a, seg.b) >= 2)
}

/**
 * A valley that stops short of the ridge is pulled along its own line
 * into that node, so jack rafters meet it instead of running past.
 */
export function connectValleys(skeleton: SkeletonEdge[]): SkeletonEdge[] {
  const segs = skeleton.map((seg) => ({
    ...seg,
    a: { ...seg.a },
    b: { ...seg.b },
    sites: [seg.sites[0], seg.sites[1]] as [number, number],
  }))
  for (const valley of segs) {
    if (valley.kind !== 'valley') continue
    const lowA = valley.z0 <= valley.z1
    const foot = lowA ? valley.a : valley.b
    const head = lowA ? valley.b : valley.a
    const zFoot = lowA ? valley.z0 : valley.z1
    const zHead = lowA ? valley.z1 : valley.z0
    const joined = segs.some(
      (other) =>
        other !== valley &&
        (distance(other.a, head) < 8 ||
          distance(other.b, head) < 8 ||
          distanceToSegment(head, other.a, other.b) < 6),
    )
    if (joined) continue
    const dx = head.x - foot.x
    const dy = head.y - foot.y
    const run = Math.hypot(dx, dy)
    if (run < 4) continue
    let best: Point | null = null
    let bestReach = Infinity
    for (const other of segs) {
      if (other === valley) continue
      const t = rayOnSegment(foot, dx, dy, other.a, other.b)
      if (t == null || t < 1.05 || t > 2.4) continue
      const p = { x: foot.x + dx * t, y: foot.y + dy * t }
      const nearA = distance(p, other.a) <= distance(p, other.b)
      const node = nearA ? other.a : other.b
      if (distance(p, node) > 8) continue
      const reach = Math.hypot(node.x - foot.x, node.y - foot.y)
      if (reach < run + 2 || reach >= bestReach) continue
      bestReach = reach
      best = node
    }
    if (!best) continue
    const zNew = zFoot + (zHead - zFoot) * (bestReach / run)
    if (lowA) {
      valley.b = { x: best.x, y: best.y }
      valley.z1 = zNew
    } else {
      valley.a = { x: best.x, y: best.y }
      valley.z0 = zNew
    }
    valley.lengthM = Math.hypot(distance(valley.a, valley.b), valley.z1 - valley.z0) / PX_PER_METER
  }
  return segs
}

export function endNear(seg: SkeletonEdge, point: Point): boolean {
  return distance(seg.a, point) < 3 || distance(seg.b, point) < 3
}

export function moveEnd(seg: SkeletonEdge, from: Point, to: Point) {
  let moved = false
  if (distance(seg.a, from) < 3) {
    seg.a = { x: to.x, y: to.y }
    moved = true
  }
  if (distance(seg.b, from) < 3) {
    seg.b = { x: to.x, y: to.y }
    moved = true
  }
  if (!moved) return
  seg.lengthM = Math.hypot(distance(seg.a, seg.b), seg.z1 - seg.z0) / PX_PER_METER
}

export function lineCross(a: SkeletonEdge, b: SkeletonEdge): Point | null {
  const dax = a.b.x - a.a.x
  const day = a.b.y - a.a.y
  const dbx = b.b.x - b.a.x
  const dby = b.b.y - b.a.y
  const den = dax * dby - day * dbx
  if (Math.abs(den) < 1e-6) return null
  const t = ((b.a.x - a.a.x) * dby - (b.a.y - a.a.y) * dbx) / den
  return { x: a.a.x + dax * t, y: a.a.y + day * t }
}

/**
 * A corner where two roofs meet keeps its slope.
 * Only a wall the user marked as a bay flattens the ridge in front of it,
 * and the piece that would climb from that ridge up to the main roof.
 */
export function levelRidges(skeleton: SkeletonEdge[], edges: Edge[], bayWalls: number[]): SkeletonEdge[] {
  if (bayWalls.length === 0) return skeleton
  const drop = new Set<number>()
  for (const index of bayWalls) {
    const edge = edges[index]
    if (!edge) continue
    const origin = midpoint(edge.a, edge.b)
    let face = -1
    let bestT = Infinity
    skeleton.forEach((seg, i) => {
      if (seg.kind !== 'ridge') return
      const t = rayOnSegment(origin, edge.nx, edge.ny, seg.a, seg.b)
      if (t != null && t > 8 && t < bestT) {
        face = i
        bestT = t
      }
    })
    if (face < 0) continue
    const board = skeleton[face]
    const faceZ = Math.min(board.z0, board.z1)
    if (Math.abs(board.z0 - board.z1) >= 0.5) drop.add(face)
    skeleton.forEach((seg, i) => {
      if (i === face || seg.kind !== 'ridge' || Math.abs(seg.z0 - seg.z1) < 0.5) return
      const touchA = distance(seg.a, board.a) < 3 || distance(seg.a, board.b) < 3
      const touchB = distance(seg.b, board.a) < 3 || distance(seg.b, board.b) < 3
      if (!touchA && !touchB) return
      const zTouch = touchA ? seg.z0 : seg.z1
      const zFar = touchA ? seg.z1 : seg.z0
      if (zFar > zTouch + 0.5 && zTouch <= faceZ + 1) drop.add(i)
    })
  }
  return skeleton.map((seg, i) => {
    if (!drop.has(i)) return seg
    const z = Math.min(seg.z0, seg.z1)
    return { ...seg, z0: z, z1: z, lengthM: distance(seg.a, seg.b) / PX_PER_METER }
  })
}

/**
 * A wall whose rays never meet the skeleton has no ridge.
 * The missing board is the equal-pitch line between that wall and the one it faces.
 */
export function fillMissingRidges(
  edges: Edge[],
  poly: Point[],
  skeleton: SkeletonEdge[],
  k: number,
  gableEdge: number | null = null,
): SkeletonEdge[] {
  const extra: SkeletonEdge[] = []
  const have = skeleton.slice()

  const flush = (edge: Edge, oppIndex: number, points: Point[]) => {
    if (points.length < 2 || oppIndex < 0) return
    const opp = edges[oppIndex]
    if (!opp || isAdjacent(edge.index, opp.index, edges.length)) return
    const a = points[0]
    const b = points[points.length - 1]
    if (distance(a, b) < 12) return
    const grown = extendRidge(a, b, have)
    const mid = midpoint(grown.a, grown.b)
    if (!pointInPolygon(mid, poly)) return
    if (ridgeCovered(have, grown.a, grown.b) || ridgeCovered(extra, grown.a, grown.b)) return
    const z0 = Math.max(0, distToEdge(edge, grown.a)) * k
    const z1 = Math.max(0, distToEdge(edge, grown.b)) * k
    extra.push({
      kind: 'ridge',
      a: grown.a,
      b: grown.b,
      z0,
      z1,
      lengthM: Math.hypot(distance(grown.a, grown.b), z1 - z0) / PX_PER_METER,
      sites: [edge.index, opp.index],
    })
  }

  for (const edge of edges) {
    if (edge.index === gableEdge) continue
    const steps = Math.max(3, Math.ceil(edge.len / 24))
    let oppIndex = -1
    let run: Point[] = []
    const close = () => {
      flush(edge, oppIndex, run)
      oppIndex = -1
      run = []
    }
    for (let i = 0; i < steps; i++) {
      const origin = lerp(edge.a, edge.b, (i + 0.5) / steps)
      const wall = firstPlaneHit(origin, edge, edges)
      const sk = nearestSkeletonT(origin, edge.nx, edge.ny, have)
      if (!wall || (sk != null && sk < wall.t - 6)) {
        close()
        continue
      }
      const point = {
        x: origin.x + edge.nx * wall.t,
        y: origin.y + edge.ny * wall.t,
      }
      if (!pointInPolygon(point, poly)) {
        close()
        continue
      }
      if (oppIndex !== wall.edge) close()
      oppIndex = wall.edge
      run.push(point)
    }
    close()
  }

  if (extra.length === 0) return skeleton
  return mergeCollinear([...skeleton, ...extra])
}

export function nearestSkeletonT(
  origin: Point,
  nx: number,
  ny: number,
  skeleton: SkeletonEdge[],
): number | null {
  let best = Infinity
  for (const seg of skeleton) {
    if (seg.kind === 'verge') continue
    const t = rayOnSegment(origin, nx, ny, seg.a, seg.b)
    if (t != null && t > 4 && t < best) best = t
  }
  return Number.isFinite(best) ? best : null
}

export function ridgeCovered(skeleton: SkeletonEdge[], a: Point, b: Point): boolean {
  const mid = midpoint(a, b)
  return skeleton.some(
    (seg) =>
      seg.kind === 'ridge' &&
      distanceToSegment(mid, seg.a, seg.b) < 8 &&
      distanceToSegment(a, seg.a, seg.b) < 14 &&
      distanceToSegment(b, seg.a, seg.b) < 14,
  )
}

/** Pull a new ridge out until it meets a hip, valley or another ridge. */
export function extendRidge(
  a: Point,
  b: Point,
  skeleton: SkeletonEdge[],
): { a: Point; b: Point } {
  const grow = (outer: Point, inner: Point): Point => {
    const dx = outer.x - inner.x
    const dy = outer.y - inner.y
    if (dx * dx + dy * dy < 16) return outer
    let bestT = Infinity
    let best: Point | null = null
    for (const seg of skeleton) {
      const t = rayOnSegment(inner, dx, dy, seg.a, seg.b)
      if (t == null || t < 1.08 || t > 2.4 || t >= bestT) continue
      const p = { x: inner.x + dx * t, y: inner.y + dy * t }
      bestT = t
      best = p
    }
    return best ?? outer
  }
  return { a: grow(a, b), b: grow(b, a) }
}

/** Ridge, hip and valley lines are where the rafters actually meet. */
export function skeletonFromRafters(
  hits: RafterHit[],
  eave: Point[],
  edges: Edge[],
  analysis: PlanAnalysis,
  k: number,
): SkeletonEdge[] {
  const reflex = new Set(
    analysis.corners.filter((c) => c.kind === 'reflex').map((c) => c.index),
  )
  const byIndex = new Map(edges.map((edge) => [edge.index, edge]))
  const groups = new Map<string, RafterHit[]>()
  for (const hit of hits) {
    const key = `${Math.min(hit.source, hit.hit)}:${Math.max(hit.source, hit.hit)}`
    const list = groups.get(key)
    if (list) list.push(hit)
    else groups.set(key, [hit])
  }

  const raw: SkeletonEdge[] = []
  for (const [key, group] of groups) {
    const [ia, ib] = key.split(':').map(Number)
    const e1 = byIndex.get(ia)
    const e2 = byIndex.get(ib)
    if (!e1 || !e2) continue
    const line = bisectorLine(e1, e2)
    if (!line) continue

    const ts = group.map((item) => projectOnLine(item.end, line.origin, line.dir))
    let lo = Math.min(...ts)
    let hi = Math.max(...ts)
    const events = bisectorEvents(line, e1, e2, edges, eave)
    const below = events.filter((t) => t < lo - 1).sort((a, b) => b - a)[0]
    const above = events.filter((t) => t > hi + 1).sort((a, b) => a - b)[0]
    if (below != null) lo = below
    if (above != null) hi = above
    if (hi - lo < 3) continue

    const a = pointOnLine(line.origin, line.dir, lo)
    const b = pointOnLine(line.origin, line.dir, hi)
    const adjacent = isAdjacent(ia, ib, edges.length)
    let kind: SkeletonKind = 'ridge'
    if (adjacent) {
      const shared = sharedVertex(ia, ib, edges.length)
      kind = reflex.has(shared) ? 'valley' : 'hip'
    }
    const z0 = Math.max(0, distToEdge(e1, a)) * k
    const z1 = Math.max(0, distToEdge(e1, b)) * k
    raw.push({
      kind,
      a,
      b,
      z0,
      z1,
      lengthM: Math.hypot(distance(a, b), z1 - z0) / PX_PER_METER,
      sites: [ia, ib],
    })
  }
  return mergeCollinear(raw)
}

export function bisectorLine(ei: Edge, ej: Edge): { origin: Point; dir: Point } | null {
  const nx = ei.nx - ej.nx
  const ny = ei.ny - ej.ny
  const rhs = ei.c - ej.c
  const len2 = nx * nx + ny * ny
  if (len2 < 1e-8) return null
  const len = Math.sqrt(len2)
  return {
    origin: { x: (nx * rhs) / len2, y: (ny * rhs) / len2 },
    dir: { x: -ny / len, y: nx / len },
  }
}

export function bisectorEvents(
  line: { origin: Point; dir: Point },
  e1: Edge,
  e2: Edge,
  edges: Edge[],
  poly: Point[],
): number[] {
  const events: number[] = []
  if (isAdjacent(e1.index, e2.index, edges.length)) {
    const vertex = poly[sharedVertex(e1.index, e2.index, edges.length)]
    events.push(projectOnLine(vertex, line.origin, line.dir))
  }
  for (const other of edges) {
    if (other.index === e1.index || other.index === e2.index) continue
    const gain = line.dir.x * e1.nx + line.dir.y * e1.ny
    const otherGain = line.dir.x * other.nx + line.dir.y * other.ny
    const denom = gain - otherGain
    if (Math.abs(denom) < 1e-6) continue
    const d1 = distToEdge(e1, line.origin)
    const d3 = distToEdge(other, line.origin)
    const t = (d3 - d1) / denom
    const p = pointOnLine(line.origin, line.dir, t)
    if (distToEdge(e1, p) < -2) continue
    if (!pointInPolygon(p, poly) && distanceToOutline(p, poly) > 3) continue
    events.push(t)
  }
  const bounds = linePolygonTs(line.origin, line.dir, poly)
  events.push(...bounds)
  return events
}

export function mergeCollinear(segments: SkeletonEdge[]): SkeletonEdge[] {
  const left = segments.slice()
  let merged = true
  while (merged) {
    merged = false
    for (let i = 0; i < left.length; i++) {
      for (let j = i + 1; j < left.length; j++) {
        const joined = tryJoin(left[i], left[j])
        if (!joined) continue
        left.splice(j, 1)
        left.splice(i, 1, joined)
        merged = true
        break
      }
      if (merged) break
    }
  }
  return left
}

export function tryJoin(a: SkeletonEdge, b: SkeletonEdge): SkeletonEdge | null {
  if (a.kind !== b.kind) return null
  const sameSites =
    (a.sites[0] === b.sites[0] && a.sites[1] === b.sites[1]) ||
    (a.sites[0] === b.sites[1] && a.sites[1] === b.sites[0])
  if (!sameSites) return null

  const pairs: Array<[Point, Point, Point, Point, number, number, number, number]> = [
    [a.b, b.a, a.a, b.b, a.z1, b.z0, a.z0, b.z1],
    [a.b, b.b, a.a, b.a, a.z1, b.z1, a.z0, b.z0],
    [a.a, b.a, a.b, b.b, a.z0, b.z0, a.z1, b.z1],
    [a.a, b.b, a.b, b.a, a.z0, b.z1, a.z1, b.z0],
  ]
  for (const [endA, endB, farA, farB, , , zFarA, zFarB] of pairs) {
    if (distance(endA, endB) > 4) continue
    const abx = endA.x - farA.x
    const aby = endA.y - farA.y
    const bcx = farB.x - endB.x
    const bcy = farB.y - endB.y
    const cross = Math.abs(abx * bcy - aby * bcx)
    const scale = Math.hypot(abx, aby) * Math.hypot(bcx, bcy)
    if (scale > 1 && cross / scale > 0.08) continue
    return {
      ...a,
      a: farA,
      b: farB,
      z0: zFarA,
      z1: zFarB,
      lengthM: Math.hypot(distance(farA, farB), zFarB - zFarA) / PX_PER_METER,
    }
  }
  return null
}

export type SkeletonJoint = {
  x: number
  y: number
  z: number
  edges: number[]
}

/** Where ridges, hips and valleys meet. The point stays on an existing end. */
export function skeletonJoints(skeleton: SkeletonEdge[]): SkeletonJoint[] {
  const joints: SkeletonJoint[] = []
  skeleton.forEach((seg, index) => {
    if (seg.kind === 'verge' || distance(seg.a, seg.b) < 2) return
    const ends = [
      { x: seg.a.x, y: seg.a.y, z: seg.z0 },
      { x: seg.b.x, y: seg.b.y, z: seg.z1 },
    ]
    for (const end of ends) {
      const hit = joints.find((joint) => Math.hypot(joint.x - end.x, joint.y - end.y) < 8)
      if (!hit) {
        joints.push({ x: end.x, y: end.y, z: end.z, edges: [index] })
        continue
      }
      if (!hit.edges.includes(index)) hit.edges.push(index)
    }
  })
  return joints
}
