import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { BeamSegment, Point } from '../types'
import { PX_PER_METER } from '../types'
import { distance, distanceToSegment, formatMeters, pointInPolygon } from '../utils/geometry'
import { formatSection, sectionKeyFor, type MaterialSections } from '../utils/drawing'
import { memberTitle, ridgeIdentity, type RoofModel, type SkeletonEdge, type TimberMember, type TimberType } from '../utils/roof'

const S = 1 / PX_PER_METER
const WALL_H = 2.7
const PLATE_H = 0.15
const BEAM_H = 0.2
const BEAM_TOP = WALL_H + PLATE_H + BEAM_H

type PartInfo = {
  id: string
  memberId?: string
  ridgeIndex?: number
  title: string
  rows: Array<{ label: string; value: string }>
}

type Props = {
  roof: RoofModel
  beams: BeamSegment[]
  /** How far ceiling beams stick out past the walls, meters. Rafters start there. */
  beamOverhangM: number
  sections: MaterialSections
  selectedMemberId: string | null
  onSelectMember: (id: string | null) => void
  onSelectRidge: (index: number) => void
}

type ViewApi = {
  fit: () => void
  setHighlight: (id: string | null) => void
}

export function RoofScene({
  roof,
  beams,
  beamOverhangM,
  sections,
  selectedMemberId,
  onSelectMember,
  onSelectRidge,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<ViewApi | null>(null)
  const onSelectRef = useRef(onSelectMember)
  const onRidgeRef = useRef(onSelectRidge)
  const selectedRef = useRef(selectedMemberId)
  const rebuildRef = useRef<
    | ((
        next: RoofModel,
        nextBeams: BeamSegment[],
        overhangM: number,
        withSkin: boolean,
        withJoists: boolean,
        nextSections: MaterialSections,
      ) => void)
    | null
  >(null)
  const fitted = useRef(false)
  onSelectRef.current = onSelectMember
  onRidgeRef.current = onSelectRidge
  selectedRef.current = selectedMemberId
  const [sheathing, setSheathing] = useState(true)
  const [joists, setJoists] = useState(true)
  const [failed, setFailed] = useState(false)
  const [part, setPart] = useState<PartInfo | null>(null)
  const setPartRef = useRef(setPart)
  setPartRef.current = setPart
  const buildRef = useRef(buildModel)
  buildRef.current = buildModel

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    } catch {
      setFailed(true)
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = skyTexture()
    scene.fog = new THREE.Fog(0xe4eee8, 40, 90)

    const camera = new THREE.PerspectiveCamera(36, 1, 0.08, 300)
    camera.position.set(8, 6, 10)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = Math.PI * 0.49
    controls.minPolarAngle = 0.18
    controls.zoomToCursor = true
    controls.screenSpacePanning = true

    scene.add(new THREE.HemisphereLight(0xf3f7f4, 0x8d9e92, 0.72))
    const sun = new THREE.DirectionalLight(0xfff4e4, 3.1)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.bias = -0.0002
    sun.shadow.normalBias = 0.035
    scene.add(sun)
    scene.add(sun.target)
    const fill = new THREE.DirectionalLight(0xd5e6ef, 0.7)
    scene.add(fill)

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(28, 48),
      new THREE.MeshStandardMaterial({ color: 0xc5d5c8, roughness: 1, metalness: 0 }),
    )
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    scene.add(ground)
    const grid = new THREE.GridHelper(24, 24, 0xb7c9bc, 0xd5e2d8)
    grid.position.y = 0.01
    scene.add(grid)

    const root = new THREE.Group()
    scene.add(root)

    const wood = woodTexture()
    const pickable: THREE.Mesh[] = []

    const resize = () => {
      const w = host.clientWidth
      const h = host.clientHeight
      if (w < 2 || h < 2) return
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(host)

    const fit = () => {
      const box = new THREE.Box3().setFromObject(root)
      if (box.isEmpty()) return
      const center = box.getCenter(new THREE.Vector3())
      const size = box.getSize(new THREE.Vector3())
      const radius = Math.max(size.x, size.y, size.z, 1) * 0.72
      const dist = radius / Math.sin((camera.fov * Math.PI) / 360)
      camera.position.set(
        center.x + dist * 0.72,
        center.y + dist * 0.42,
        center.z + dist * 0.78,
      )
      controls.target.copy(center)
      controls.minDistance = Math.max(0.6, radius * 0.35)
      controls.maxDistance = radius * 8
      controls.update()
      sun.position.set(center.x + radius * 1.1, center.y + radius * 2.1, center.z + radius * 0.45)
      sun.target.position.copy(center)
      sun.target.updateMatrixWorld()
      fill.position.set(center.x - radius, center.y + radius, center.z - radius)
      const span = radius * 2.4
      const shadow = sun.shadow.camera
      shadow.left = -span
      shadow.right = span
      shadow.top = span
      shadow.bottom = -span
      shadow.near = 0.1
      shadow.far = radius * 10
      shadow.updateProjectionMatrix()
      ground.position.set(center.x, box.min.y - 0.02, center.z)
      grid.position.set(center.x, box.min.y - 0.01, center.z)
      scene.fog = new THREE.Fog(0xe4eee8, dist * 1.4, dist * 6)
    }

    const setHighlight = (id: string | null) => {
      for (const mesh of pickable) {
        const mat = mesh.material
        if (!(mat instanceof THREE.MeshStandardMaterial)) continue
        const on = id != null && (mesh.userData.partId === id || mesh.userData.memberId === id)
        mat.emissive.set(on ? 0xc4552a : 0x000000)
        mat.emissiveIntensity = on ? 0.7 : 0
      }
    }

    viewRef.current = { fit, setHighlight }

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downX = 0
    let downY = 0
    const onDown = (event: PointerEvent) => {
      downX = event.clientX
      downY = event.clientY
    }
    const onUp = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - downX, event.clientY - downY) > 6) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(pickable, false)
      const info = hits[0]?.object.userData.part as PartInfo | undefined
      setPartRef.current(info ?? null)
      viewRef.current?.setHighlight(info?.id ?? null)
      onSelectRef.current(info?.memberId ?? null)
      if (info?.ridgeIndex != null) onRidgeRef.current(info.ridgeIndex)
    }
    const blockMenu = (event: Event) => event.preventDefault()
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('contextmenu', blockMenu)

    let frame = 0
    const loop = () => {
      controls.update()
      renderer.render(scene, camera)
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)

    const api = {
      root,
      pickable,
      wood,
      rebuild(
        next: RoofModel,
        nextBeams: BeamSegment[],
        overhangM: number,
        withSkin: boolean,
        withJoists: boolean,
        nextSections: MaterialSections,
      ) {
        disposeObject(root)
        root.clear()
        pickable.length = 0
        buildRef.current(root, pickable, next, nextBeams, overhangM, withSkin, withJoists, wood, nextSections)
        setHighlight(null)
      },
    }
    rebuildRef.current = api.rebuild

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('contextmenu', blockMenu)
      controls.dispose()
      disposeObject(root)
      wood.dispose()
      ground.geometry.dispose()
      ;(ground.material as THREE.Material).dispose()
      renderer.dispose()
      host.removeChild(renderer.domElement)
      viewRef.current = null
      rebuildRef.current = null
      fitted.current = false
    }
  }, [])

  useEffect(() => {
    const rebuild = rebuildRef.current
    if (!rebuild) return
    rebuild(roof, beams, beamOverhangM, sheathing, joists, sections)
    if (!fitted.current) {
      viewRef.current?.fit()
      fitted.current = true
    }
    viewRef.current?.setHighlight(selectedRef.current)
  }, [roof, beams, beamOverhangM, sheathing, joists, sections])

  useEffect(() => {
    if (!selectedMemberId) return
    viewRef.current?.setHighlight(selectedMemberId)
  }, [selectedMemberId])

  return (
    <div className="canvas-wrap scene-host">
      <div ref={hostRef} className="scene-view" />
      {failed ? (
        <p className="canvas-hint">WebGL недоступен в этом окне.</p>
      ) : (
        <>
          <div className="scene-tools">
            <button
              type="button"
              className={sheathing ? 'btn' : 'btn ghost'}
              onClick={() => setSheathing((value) => !value)}
            >
              Обшивка
            </button>
            <button
              type="button"
              className={joists ? 'btn' : 'btn ghost'}
              onClick={() => setJoists((value) => !value)}
            >
              Балки
            </button>
            <button type="button" className="btn ghost" onClick={() => viewRef.current?.fit()}>
              Вид
            </button>
          </div>
          {part && (
            <aside className="part-card">
              <h2>{part.title}</h2>
              <ul>
                {part.rows.map((row) => (
                  <li key={row.label}>
                    <span>{row.label}</span>
                    <strong>{row.value}</strong>
                  </li>
                ))}
              </ul>
            </aside>
          )}
          <p className="canvas-hint">
            Левая кнопка — обзор, колесо — масштаб, правая — сдвиг. Клик по детали — имя и размеры.
          </p>
        </>
      )}
    </div>
  )
}

function buildModel(
  root: THREE.Group,
  pickable: THREE.Mesh[],
  roof: RoofModel,
  beams: BeamSegment[],
  beamOverhangM: number,
  sheathing: boolean,
  joists: boolean,
  wood: THREE.Texture,
  sections: MaterialSections,
) {
  const seat = makeSeat(roof.walls, beamOverhangM)
  addWalls(root, pickable, roof)
  addFloor(root, roof)
  if (joists) {
    addJoists(root, pickable, beams, wood, sections)
    addRim(root, pickable, seat, wood, sections)
  }
  if (sheathing) {
    addSheathing(root, pickable, roof, seat, shingleMaterial())
    addCaps(root, pickable, roof, seat)
    addSoffit(root, pickable, roof, seat)
  }
  addFascia(root, pickable, seat, wood, sections)
  for (let i = 0; i < roof.members.length; i++) {
    const member = roof.members[i]
    if (member.lengthM < 0.05) continue
    addMember(root, pickable, roof, member, i, wood, seat, sections)
  }
  addHeightLabel(root, roof, seat)
}

function addMember(
  root: THREE.Group,
  pickable: THREE.Mesh[],
  roof: RoofModel,
  member: TimberMember,
  index: number,
  wood: THREE.Texture,
  seat: Seat,
  sections: MaterialSections,
) {
    const low = member.z0 <= member.z1 ? member.start : member.end
    const onBound = roof.skeleton.some(
      (seg) =>
        (seg.kind === 'valley' || seg.kind === 'hip') && distanceToSegment(low, seg.a, seg.b) < 8,
    )
    const placed = onBound ? { start: member.start, end: member.end, z0: member.z0, z1: member.z1 } : placeMember(member, seat)
  const size = sectionMeters(member.type, sections)
  const start = member.type === 'mauerlat' ? plateAt(member.start) : roofAt(placed.start, placed.z0)
  const end = member.type === 'mauerlat' ? plateAt(member.end) : roofAt(placed.end, placed.z1)
  const mesh = makeBoard(
    start,
    end,
    size.w,
    size.h,
    woodMaterial(tint(timberHex(member.type), index), wood),
    0,
  )
  if (!mesh) return
  const plan = Math.hypot(placed.end.x - placed.start.x, placed.end.y - placed.start.y)
  const lengthM = Math.hypot(plan, placed.z1 - placed.z0) / PX_PER_METER
  const rows = [
    { label: 'Длина', value: formatMeters(lengthM) },
    { label: 'Сечение', value: sectionText(size.w, size.h) },
  ]
  const ridge = member.type === 'ridge-board' ? ridgeIdentity(roof, member.start, member.end) : null
  if (ridge) rows.unshift({ label: 'Номер', value: String(ridge.n) })
  if (member.type !== 'mauerlat' && member.type !== 'ridge-board') {
    rows.push({ label: 'Уклон', value: `${member.slopeDeg.toFixed(1)}°` })
    rows.push({ label: 'Прямой рез', value: `${member.plumbCutDeg.toFixed(1)}°` })
  }
  tagPart(mesh, pickable, {
    id: member.id,
    memberId: member.id,
    ridgeIndex: ridge?.index,
    title: ridge ? `Конёк ${ridge.n}` : memberTitle(member.type),
    rows,
  })
  mesh.castShadow = true
  mesh.receiveShadow = true
  root.add(mesh)
}

function addWalls(root: THREE.Group, pickable: THREE.Mesh[], roof: RoofModel) {
  const poly = roof.walls
  if (poly.length < 3) return
  const shape = new THREE.Shape()
  shape.moveTo(poly[0].x * S, poly[0].y * S)
  for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i].x * S, poly[i].y * S)
  const geom = new THREE.ExtrudeGeometry(shape, { depth: WALL_H, bevelEnabled: false })
  geom.rotateX(Math.PI / 2)
  geom.translate(0, WALL_H, 0)
  const mesh = new THREE.Mesh(
    geom,
    new THREE.MeshStandardMaterial({ color: 0xd5e2da, roughness: 0.94, metalness: 0 }),
  )
  mesh.castShadow = true
  mesh.receiveShadow = true
  tagPart(mesh, pickable, {
    id: 'walls',
    title: 'Стены',
    rows: [
      { label: 'Высота', value: formatMeters(WALL_H) },
      { label: 'Периметр', value: formatMeters(roof.analysis.perimeterM) },
    ],
  })
  root.add(mesh)
}

function addFloor(root: THREE.Group, roof: RoofModel) {
  const poly = roof.walls
  if (poly.length < 3) return
  const shape = new THREE.Shape()
  shape.moveTo(poly[0].x * S, poly[0].y * S)
  for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i].x * S, poly[i].y * S)
  const geom = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false })
  geom.rotateX(Math.PI / 2)
  geom.translate(0, 0.08, 0)
  const mesh = new THREE.Mesh(
    geom,
    new THREE.MeshStandardMaterial({ color: 0xc8b59a, roughness: 0.95, metalness: 0, side: THREE.DoubleSide }),
  )
  mesh.receiveShadow = true
  mesh.raycast = noopRaycast
  root.add(mesh)
}

function addJoists(
  root: THREE.Group,
  pickable: THREE.Mesh[],
  beams: BeamSegment[],
  wood: THREE.Texture,
  sections: MaterialSections,
) {
  const template = woodMaterial(0xa78462, wood)
  const y = WALL_H + PLATE_H + BEAM_H / 2
  const beamW = sections.beam.thicknessMm / 1000
  const beamH = sections.beam.widthMm / 1000
  for (const beam of beams) {
    const a = atHeight(beam.start, y)
    const b = atHeight(beam.end, y)
    const mesh = makeBoard(a, b, beamW, beamH, template, 0)
    if (!mesh) continue
    const overhang = Math.max(0, (beam.lengthM - beam.spanM) / 2)
    tagPart(mesh, pickable, {
      id: `beam-${beam.index}`,
      title: 'Напольная балка',
      rows: [
        { label: 'Длина', value: formatMeters(beam.lengthM) },
        { label: 'Пролёт', value: formatMeters(beam.spanM) },
        { label: 'Свес', value: formatMeters(overhang) },
        { label: 'Сечение', value: `${formatSection(sections.beam)} мм` },
      ],
    })
    mesh.castShadow = true
    mesh.receiveShadow = true
    root.add(mesh)
  }
  template.dispose()
}

function addRim(
  root: THREE.Group,
  pickable: THREE.Mesh[],
  seat: Seat,
  wood: THREE.Texture,
  sections: MaterialSections,
) {
  const template = woodMaterial(0x8d6844, wood)
  const y = WALL_H + PLATE_H + BEAM_H / 2
  const beamW = sections.beam.thicknessMm / 1000
  const beamH = sections.beam.widthMm / 1000
  const ring = seat.ring
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const mesh = makeBoard(atHeight(a, y), atHeight(b, y), beamW, beamH, template, 0)
    if (!mesh) continue
    tagPart(mesh, pickable, {
      id: `rim-${i}`,
      title: 'Обвязка свеса',
      rows: [
        { label: 'Длина', value: formatMeters(distance(a, b) / PX_PER_METER) },
        { label: 'Сечение', value: `${formatSection(sections.beam)} мм` },
      ],
    })
    mesh.castShadow = true
    mesh.receiveShadow = true
    root.add(mesh)
  }
  template.dispose()
}

function addSheathing(
  root: THREE.Group,
  pickable: THREE.Mesh[],
  roof: RoofModel,
  seat: Seat,
  material: THREE.MeshStandardMaterial,
) {
  for (const face of roof.faces) {
    if (face.polygon.length < 3) continue
    const base = face.polygon.map((p) => {
      const z = zOnRoof(p, roof)
      return roofAt(seat.point(p, z, true), z)
    })
    const normal = upwardNormal(base)
    if (!normal) continue
    const top = base.map((p) => p.clone().addScaledVector(normal, 0.11))
    const bottom = base.map((p) => p.clone().addScaledVector(normal, 0.09))
    const indices = triangulatePolygon(face.polygon)
    if (indices.length === 0) continue
    const positions: number[] = []
    const normals: number[] = []
    const uvs: number[] = []
    const push = (p: THREE.Vector3, n: THREE.Vector3) => {
      positions.push(p.x, p.y, p.z)
      normals.push(n.x, n.y, n.z)
      uvs.push(p.x * 1.7, p.z * 1.7)
    }
    const emit = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, n: THREE.Vector3) => {
      const facing = tri(a, b, c)
      if (facing.dot(n) < 0) {
        push(a, n)
        push(c, n)
        push(b, n)
      } else {
        push(a, n)
        push(b, n)
        push(c, n)
      }
    }
    const down = normal.clone().negate()
    for (const [i, j, k] of indices) {
      emit(top[i], top[j], top[k], normal)
      emit(bottom[i], bottom[j], bottom[k], down)
    }
    const side = new THREE.Vector3()
    for (let i = 0; i < top.length; i++) {
      const j = (i + 1) % top.length
      side.crossVectors(top[j].clone().sub(top[i]), bottom[i].clone().sub(top[i]))
      if (side.lengthSq() < 1e-8) continue
      side.normalize()
      emit(top[i], top[j], bottom[j], side)
      emit(top[i], bottom[j], bottom[i], side)
    }
    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    const mesh = new THREE.Mesh(geom, material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    tagPart(mesh, pickable, {
      id: `sheathing-${face.edgeIndex}`,
      title: 'Обшивка ската',
      rows: [
        { label: 'Скат', value: String(face.edgeIndex + 1) },
        { label: 'Толщина', value: '20 мм' },
      ],
    })
    root.add(mesh)
  }
}

function addCaps(root: THREE.Group, pickable: THREE.Mesh[], roof: RoofModel, seat: Seat) {
  const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x24362e, roughness: 0.45, metalness: 0.4 })
  const hipMat = new THREE.MeshStandardMaterial({ color: 0x3d5c4c, roughness: 0.5, metalness: 0.28 })
  const valleyMat = new THREE.MeshStandardMaterial({ color: 0x6a4038, roughness: 0.48, metalness: 0.22 })
  for (const seg of roof.skeleton) {
    if (seg.lengthM < 0.2) continue
    if (seg.kind === 'ridge') addLooseBoard(root, pickable, roof, seg, seat, 0.2, 0.04, ridgeMat, 0.13)
    if (seg.kind === 'hip') addLooseBoard(root, pickable, roof, seg, seat, 0.12, 0.03, hipMat, 0.12)
    if (seg.kind === 'valley') addLooseBoard(root, pickable, roof, seg, seat, 0.1, 0.025, valleyMat, 0.11)
  }
}

function addSoffit(root: THREE.Group, pickable: THREE.Mesh[], roof: RoofModel, seat: Seat) {
  if (seat.ring.length !== roof.walls.length || seat.ring.length < 3) return
  const material = new THREE.MeshStandardMaterial({
    color: 0xe7efe9,
    roughness: 0.9,
    metalness: 0,
    side: THREE.DoubleSide,
  })
  const y = WALL_H + PLATE_H
  for (let i = 0; i < seat.ring.length; i++) {
    const e0 = seat.ring[i]
    const e1 = seat.ring[(i + 1) % seat.ring.length]
    const w0 = roof.walls[i]
    const w1 = roof.walls[(i + 1) % roof.walls.length]
    if (distance(e0, w0) < 4) continue
    const quad = [atHeight(e0, y), atHeight(e1, y), atHeight(w1, y), atHeight(w0, y)]
    const geom = new THREE.BufferGeometry()
    const positions = quad.flatMap((p) => [p.x, p.y, p.z])
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geom.setIndex([0, 1, 2, 0, 2, 3])
    geom.computeVertexNormals()
    const mesh = new THREE.Mesh(geom, material)
    mesh.receiveShadow = true
    tagPart(mesh, pickable, {
      id: `soffit-${i}`,
      title: 'Подшивка свеса',
      rows: [
        { label: 'Длина', value: formatMeters(distance(e0, e1) / PX_PER_METER) },
        { label: 'Вынос', value: formatMeters(distance(e0, w0) / PX_PER_METER) },
      ],
    })
    root.add(mesh)
  }
}

function addFascia(
  root: THREE.Group,
  pickable: THREE.Mesh[],
  seat: Seat,
  wood: THREE.Texture,
  sections: MaterialSections,
) {
  const poly = seat.ring
  const template = woodMaterial(0x6d5138, wood)
  const y = BEAM_TOP - 0.08
  const thickness = sections.fascia.thicknessMm / 1000
  const width = sections.fascia.widthMm / 1000
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const out = outwardNormal(a, b, poly)
    const va = atHeight(a, y)
    const vb = atHeight(b, y)
    va.x += out.x * 0.03
    va.z += out.y * 0.03
    vb.x += out.x * 0.03
    vb.z += out.y * 0.03
    const mesh = makeBoard(va, vb, thickness, width, template, 0)
    if (!mesh) continue
    tagPart(mesh, pickable, {
      id: `fascia-${i}`,
      title: 'Лобовая доска',
      rows: [
        { label: 'Длина', value: formatMeters(distance(a, b) / PX_PER_METER) },
        { label: 'Сечение', value: `${formatSection(sections.fascia)} мм` },
      ],
    })
    mesh.castShadow = true
    mesh.receiveShadow = true
    root.add(mesh)
  }
  template.dispose()
}

function addLooseBoard(
  root: THREE.Group,
  pickable: THREE.Mesh[],
  roof: RoofModel,
  seg: SkeletonEdge,
  seat: Seat,
  width: number,
  height: number,
  material: THREE.Material,
  lift: number,
) {
  const along = seg.kind === 'hip' || seg.kind === 'valley'
  const slid = along
    ? slideOuterEnd(seg.a, seg.b, seg.z0, seg.z1, seat.ring)
    : { start: seg.a, end: seg.b, z0: seg.z0, z1: seg.z1 }
  const a = along ? slid.start : seat.point(seg.a, seg.z0)
  const b = along ? slid.end : seat.point(seg.b, seg.z1)
  const mesh = makeBoard(roofAt(a, slid.z0), roofAt(b, slid.z1), width, height, material, lift)
  if (!mesh) return
  const ridge = seg.kind === 'ridge' ? ridgeIdentity(roof, seg.a, seg.b) : null
  const title = ridge
    ? `Конёк ${ridge.n}`
    : seg.kind === 'hip'
      ? 'Накосное стропило'
      : 'Ендовное стропило'
  const rows = [
    { label: 'Длина', value: formatMeters(Math.hypot(distance(a, b), slid.z1 - slid.z0) / PX_PER_METER) },
    { label: 'Сечение', value: sectionText(width, height) },
  ]
  if (ridge) rows.unshift({ label: 'Номер', value: String(ridge.n) })
  tagPart(mesh, pickable, {
    id: `cap-${seg.kind}-${pickable.length}`,
    ridgeIndex: ridge?.index,
    title,
    rows,
  })
  mesh.castShadow = true
  mesh.receiveShadow = true
  root.add(mesh)
}

function addHeightLabel(root: THREE.Group, roof: RoofModel, seat: Seat) {
  let best: SkeletonEdge | null = null
  for (const seg of roof.skeleton) {
    if (seg.kind !== 'ridge') continue
    if (!best || seg.lengthM > best.lengthM) best = seg
  }
  if (!best) return
  const zMid = (best.z0 + best.z1) / 2
  const mid = roofAt(seat.point(midpoint(best.a, best.b), zMid), zMid)
  mid.y += 0.55
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = 'rgba(250, 252, 250, 0.94)'
  roundRect(ctx, 8, 10, 496, 76, 16)
  ctx.fill()
  ctx.fillStyle = '#0b3d2e'
  ctx.font = '600 34px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(
    `высота ${formatMeters(roof.ridgeHeightM)} · конёк ${formatMeters(best.lengthM)}`,
    256,
    48,
  )
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false }))
  sprite.position.copy(mid)
  sprite.scale.set(2.4, 0.45, 1)
  root.add(sprite)
}

function makeBoard(
  a: THREE.Vector3,
  b: THREE.Vector3,
  width: number,
  height: number,
  material: THREE.Material,
  lift: number,
): THREE.Mesh | null {
  const delta = b.clone().sub(a)
  const len = delta.length()
  if (len < 0.02) return null
  const axis = delta.multiplyScalar(1 / len)
  let side = new THREE.Vector3(-axis.z, 0, axis.x)
  if (side.lengthSq() < 1e-8) side.set(1, 0, 0)
  side.normalize()
  const boardUp = new THREE.Vector3().crossVectors(side, axis)
  if (boardUp.y < 0) {
    side.negate()
    boardUp.negate()
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, len, height), material)
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, axis, boardUp))
  mesh.position.copy(a).add(b).multiplyScalar(0.5).addScaledVector(boardUp, lift)
  return mesh
}

function sectionMeters(type: TimberType, sections: MaterialSections): { w: number; h: number } {
  const size = sections[sectionKeyFor(type)]
  return { w: size.thicknessMm / 1000, h: size.widthMm / 1000 }
}

function timberHex(type: TimberType): number {
  if (type === 'mauerlat') return 0x8a4e28
  if (type === 'ridge-board') return 0x1e4a38
  if (type === 'hip-rafter') return 0x2f6a4a
  if (type === 'valley-rafter') return 0x8a4036
  if (type === 'jack-rafter') return 0xb08a58
  if (type === 'verge-rafter') return 0x6e5438
  return 0x8d6844
}

function tint(hex: number, index: number): number {
  const color = new THREE.Color(hex)
  color.multiplyScalar(0.94 + (index % 5) * 0.02)
  return color.getHex()
}

function woodMaterial(hex: number, map: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: hex,
    map,
    roughness: 0.78,
    metalness: 0.02,
  })
}

let shingleMat: THREE.MeshStandardMaterial | null = null
function shingleMaterial(): THREE.MeshStandardMaterial {
  if (shingleMat) return shingleMat
  const map = shingleTexture()
  sharedMaps.add(map)
  shingleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  })
  return shingleMat
}

function roofAt(p: Point, zPx: number): THREE.Vector3 {
  return new THREE.Vector3(p.x * S, BEAM_TOP + zPx * S, p.y * S)
}

function plateAt(p: Point): THREE.Vector3 {
  return new THREE.Vector3(p.x * S, WALL_H + PLATE_H / 2, p.y * S)
}

function atHeight(p: Point, y: number): THREE.Vector3 {
  return new THREE.Vector3(p.x * S, y, p.y * S)
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function zOnRoof(p: Point, roof: RoofModel): number {
  let bestD = Infinity
  let bestZ = 0
  for (const seg of roof.skeleton) {
    const dx = seg.b.x - seg.a.x
    const dy = seg.b.y - seg.a.y
    const len2 = dx * dx + dy * dy
    const t =
      len2 < 1e-6 ? 0 : Math.min(1, Math.max(0, ((p.x - seg.a.x) * dx + (p.y - seg.a.y) * dy) / len2))
    const q = { x: seg.a.x + dx * t, y: seg.a.y + dy * t }
    const d = distance(p, q)
    if (d < bestD) {
      bestD = d
      bestZ = seg.z0 + (seg.z1 - seg.z0) * t
    }
  }
  return bestD < 18 ? bestZ : 0
}

type Seat = {
  ring: Point[]
  point: (p: Point, zPx: number, corner?: boolean) => Point
}

function placeMember(
  member: TimberMember,
  seat: Seat,
): { start: Point; end: Point; z0: number; z1: number } {
  if (member.type === 'hip-rafter' || member.type === 'valley-rafter') {
    return slideOuterEnd(member.start, member.end, member.z0, member.z1, seat.ring)
  }
  if (member.type === 'ridge-board' || member.type === 'mauerlat') {
    return { start: member.start, end: member.end, z0: member.z0, z1: member.z1 }
  }
  const startLow = member.z0 <= member.z1
  if (startLow) {
    return { start: seat.point(member.start, member.z0), end: member.end, z0: member.z0, z1: member.z1 }
  }
  return { start: member.start, end: seat.point(member.end, member.z1), z0: member.z0, z1: member.z1 }
}

/** Keep a hip or valley on its own line and land the outer end on the beam overhang. */
function slideOuterEnd(
  start: Point,
  end: Point,
  z0: number,
  z1: number,
  ring: Point[],
): { start: Point; end: Point; z0: number; z1: number } {
  const keep = { start, end, z0, z1 }
  const lowStart = z0 <= z1
  if (Math.min(z0, z1) > 16 || ring.length < 3) return keep
  const foot = lowStart ? start : end
  const head = lowStart ? end : start
  const zFoot = Math.min(z0, z1)
  const zHead = Math.max(z0, z1)
  const hit = rayOnRing(head, foot, ring)
  if (!hit) return keep
  const run = Math.hypot(foot.x - head.x, foot.y - head.y)
  const reach = Math.hypot(hit.x - head.x, hit.y - head.y)
  if (run < 2) return keep
  const zHit = zHead + (zFoot - zHead) * (reach / run)
  if (lowStart) return { start: hit, end, z0: zHit, z1 }
  return { start, end: hit, z0, z1: zHit }
}

function rayOnRing(head: Point, foot: Point, ring: Point[]): Point | null {
  const dx = foot.x - head.x
  const dy = foot.y - head.y
  if (dx * dx + dy * dy < 4) return null
  let extend: { t: number; p: Point } | null = null
  let inside: { t: number; p: Point } | null = null
  for (let i = 0; i < ring.length; i++) {
    const hit = raySegment(head, dx, dy, ring[i], ring[(i + 1) % ring.length])
    if (!hit || hit.t < 0.35 || hit.t > 2.2) continue
    if (hit.t >= 0.98) {
      if (!extend || hit.t < extend.t) extend = hit
    } else if (!inside || hit.t > inside.t) {
      inside = hit
    }
  }
  return (extend ?? inside)?.p ?? null
}

function raySegment(
  origin: Point,
  dx: number,
  dy: number,
  a: Point,
  b: Point,
): { t: number; p: Point } | null {
  const ex = b.x - a.x
  const ey = b.y - a.y
  const det = dx * ey - dy * ex
  if (Math.abs(det) < 1e-6) return null
  const ox = a.x - origin.x
  const oy = a.y - origin.y
  const t = (ox * ey - oy * ex) / det
  const u = (ox * dy - oy * dx) / det
  if (u < -0.02 || u > 1.02) return null
  return { t, p: { x: origin.x + dx * t, y: origin.y + dy * t } }
}

function makeSeat(walls: Point[], overhangM: number): Seat {
  const overhangPx = Math.max(0.4, overhangM) * PX_PER_METER
  const ring = offsetRing(walls, overhangPx) ?? walls
  return {
    ring,
    point: (p, zPx, corner = false) => seatPoint(p, zPx, walls, overhangPx, corner),
  }
}

function seatPoint(p: Point, zPx: number, walls: Point[], overhangPx: number, corner: boolean): Point {
  if (zPx > 16 || walls.length < 3) return p
  let nearest = 0
  let best = Infinity
  for (let i = 0; i < walls.length; i++) {
    const d = distance(p, walls[i])
    if (d < best) {
      best = d
      nearest = i
    }
  }
  if (best < 40 && cornerIsReflex(walls, nearest)) return p
  if (corner && best < 28) {
    const at = offsetCorner(walls, nearest, overhangPx)
    if (at) return at
  }
  const edges = outwardEdges(walls)
  let edge = edges[0]
  let bestEdge = Infinity
  let tHit = 0
  for (const item of edges) {
    const t = projectUnit(p, item.a, item.b)
    const q = {
      x: item.a.x + (item.b.x - item.a.x) * t,
      y: item.a.y + (item.b.y - item.a.y) * t,
    }
    const d = distance(p, q)
    if (d < bestEdge) {
      bestEdge = d
      edge = item
      tHit = t
    }
  }
  return {
    x: edge.a.x + (edge.b.x - edge.a.x) * tHit + edge.ox * overhangPx,
    y: edge.a.y + (edge.b.y - edge.a.y) * tHit + edge.oy * overhangPx,
  }
}

type OutEdge = { index: number; a: Point; b: Point; ox: number; oy: number; dx: number; dy: number }

function outwardEdges(points: Point[]): OutEdge[] {
  return points.map((a, index) => {
    const b = points[(index + 1) % points.length]
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const normal = outwardNormal(a, b, points)
    return {
      index,
      a,
      b,
      ox: normal.x,
      oy: normal.y,
      dx: (b.x - a.x) / len,
      dy: (b.y - a.y) / len,
    }
  })
}

function offsetRing(points: Point[], dist: number): Point[] | null {
  if (points.length < 3 || dist < 1) return points.slice()
  const edges = outwardEdges(points)
  const lines = edges.map((edge) => ({
    ox: edge.a.x + edge.ox * dist,
    oy: edge.a.y + edge.oy * dist,
    dx: edge.dx,
    dy: edge.dy,
  }))
  const ring: Point[] = []
  for (let i = 0; i < points.length; i++) {
    const prev = lines[(i - 1 + lines.length) % lines.length]
    const cur = lines[i]
    const hit = lineHit(prev, cur)
    if (!hit) return null
    ring.push(hit)
  }
  return ring
}

function offsetCorner(points: Point[], index: number, dist: number): Point | null {
  const edges = outwardEdges(points)
  const prev = edges[(index - 1 + edges.length) % edges.length]
  const cur = edges[index]
  return lineHit(
    { ox: prev.a.x + prev.ox * dist, oy: prev.a.y + prev.oy * dist, dx: prev.dx, dy: prev.dy },
    { ox: cur.a.x + cur.ox * dist, oy: cur.a.y + cur.oy * dist, dx: cur.dx, dy: cur.dy },
  )
}

function lineHit(
  a: { ox: number; oy: number; dx: number; dy: number },
  b: { ox: number; oy: number; dx: number; dy: number },
): Point | null {
  const det = a.dx * b.dy - a.dy * b.dx
  if (Math.abs(det) < 1e-8) return null
  const t = ((b.ox - a.ox) * b.dy - (b.oy - a.oy) * b.dx) / det
  return { x: a.ox + a.dx * t, y: a.oy + a.dy * t }
}

function projectUnit(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-6) return 0
  return Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
}

function cornerIsReflex(points: Point[], index: number): boolean {
  const n = points.length
  const a = points[(index - 1 + n) % n]
  const b = points[index]
  const c = points[(index + 1) % n]
  const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
  let area = 0
  for (let i = 0; i < n; i++) {
    const p = points[i]
    const q = points[(i + 1) % n]
    area += p.x * q.y - q.x * p.y
  }
  const winding = Math.sign(area) || 1
  return cross * winding < 0
}

function outwardNormal(a: Point, b: Point, poly: Point[]): Point {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) || 1
  const lx = -dy / len
  const ly = dx / len
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const probe = { x: mid.x + lx * 12, y: mid.y + ly * 12 }
  if (pointInPolygon(probe, poly)) return { x: -lx, y: -ly }
  return { x: lx, y: ly }
}

function triangulatePolygon(poly: Point[]): Array<[number, number, number]> {
  const n = poly.length
  if (n < 3) return []
  if (n === 3) return [[0, 1, 2]]
  const idx = poly.map((_, i) => i)
  let area = 0
  for (let i = 0; i < n; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    area += a.x * b.y - b.x * a.y
  }
  if (area < 0) idx.reverse()
  const tris: Array<[number, number, number]> = []
  let guard = n * n
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length]
      const i1 = idx[i]
      const i2 = idx[(i + 1) % idx.length]
      if (!isEar(poly, idx, i0, i1, i2)) continue
      tris.push([i0, i1, i2])
      idx.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) break
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]])
  return tris
}

function isEar(poly: Point[], idx: number[], i0: number, i1: number, i2: number): boolean {
  const a = poly[i0]
  const b = poly[i1]
  const c = poly[i2]
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  if (cross <= 1e-6) return false
  for (const k of idx) {
    if (k === i0 || k === i1 || k === i2) continue
    if (pointInTri(poly[k], a, b, c)) return false
  }
  return true
}

function pointInTri(p: Point, a: Point, b: Point, c: Point): boolean {
  const ab = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
  const bc = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x)
  const ca = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x)
  const hasNeg = ab < -1e-6 || bc < -1e-6 || ca < -1e-6
  const hasPos = ab > 1e-6 || bc > 1e-6 || ca > 1e-6
  return !(hasNeg && hasPos)
}

function upwardNormal(pts: THREE.Vector3[]): THREE.Vector3 | null {
  for (let i = 1; i < pts.length - 1; i++) {
    const n = tri(pts[0], pts[i], pts[i + 1])
    if (n.lengthSq() < 1e-8) continue
    n.normalize()
    if (n.y < 0) n.negate()
    return n
  }
  return null
}

function tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): THREE.Vector3 {
  return new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a))
}

function tagPart(mesh: THREE.Mesh, pickable: THREE.Mesh[], info: PartInfo) {
  const material = mesh.material
  if (material instanceof THREE.MeshStandardMaterial) mesh.material = material.clone()
  mesh.userData.partId = info.id
  mesh.userData.memberId = info.memberId
  mesh.userData.part = info
  pickable.push(mesh)
}

function sectionText(widthM: number, heightM: number): string {
  return `${Math.round(widthM * 1000)}×${Math.round(heightM * 1000)} мм`
}

function noopRaycast() {
  /* floor is not a roof detail */
}

function disposeObject(obj: THREE.Object3D) {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (mesh.geometry) mesh.geometry.dispose()
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    const list = Array.isArray(material) ? material : material ? [material] : []
    for (const item of list) {
      if (item === shingleMat) continue
      const mapped = item as THREE.MeshStandardMaterial
      if (mapped.map && !sharedMaps.has(mapped.map)) mapped.map.dispose()
      item.dispose()
    }
  })
}

const sharedMaps = new Set<THREE.Texture>()

function woodTexture(): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.Texture()
  ctx.fillStyle = '#e6e6e6'
  ctx.fillRect(0, 0, 128, 256)
  for (let i = 0; i < 28; i++) {
    ctx.strokeStyle = `rgba(30, 30, 30, ${0.04 + (i % 4) * 0.02})`
    ctx.lineWidth = 1 + (i % 3)
    ctx.beginPath()
    const y = (i * 37) % 256
    ctx.moveTo(0, y)
    ctx.bezierCurveTo(40, y + 6, 80, y - 5, 128, y + 2)
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(1, 2)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  sharedMaps.add(tex)
  return tex
}

function shingleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)
  ctx.fillStyle = '#6f917c'
  ctx.fillRect(0, 0, 128, 256)
  const course = 28
  for (let y = 0; y < 256; y += course) {
    ctx.fillStyle = (y / course) % 2 === 0 ? '#658674' : '#7c9d88'
    ctx.fillRect(0, y, 128, course - 2)
    ctx.strokeStyle = 'rgba(18, 36, 28, 0.45)'
    ctx.strokeRect(1, y + 1, 62, course - 4)
    ctx.strokeRect(65, y + 1, 62, course - 4)
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function skyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)
  const sky = ctx.createLinearGradient(0, 0, 0, 256)
  sky.addColorStop(0, '#d5e6dc')
  sky.addColorStop(0.55, '#e7f1ea')
  sky.addColorStop(1, '#f4f7f3')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 4, 256)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
