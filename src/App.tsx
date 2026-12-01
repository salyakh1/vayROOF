import { useEffect, useMemo, useState } from 'react'
import { DrawingBoard } from './components/DrawingBoard'
import { FloorPlanCanvas } from './components/FloorPlanCanvas'
import { RoofScene } from './components/RoofScene'
import type {
  AppStage,
  FramingSettings,
  Point,
  ViewTransform,
  WallRef,
} from './types'
import { PX_PER_METER, ZOOM_STEP } from './types'
import {
  createId,
  formatMeters,
  getWallsOutward,
  totalLengthLabel,
} from './utils/geometry'
import {
  buildFramingLayout,
  defaultFramingSettings,
  framingSummary,
} from './utils/framing'
import {
  applyNodeShifts,
  applyRidgeEdit,
  applyRidgeEnds,
  applyRidgeTunes,
  buildRoof,
  defaultRoofSettings,
  gableEndIndices,
  memberTitle,
  missingHipCorners,
  pitchForRidgeHeight,
  ridgeIdentity,
  roofNodes,
  unshiftPoint,
  withAddedMembers,
  withCornerHips,
  type AddedTimber,
  type NodeShift,
  type RidgeEdit,
  type RidgeEndStretch,
  type RidgeTune,
  type RoofModel,
  type RoofSettings,
  type TimberType,
} from './utils/roof'
import { buildSchedule, defaultSections, numberedRidges, type DrawingSheet, type MaterialSections } from './utils/drawing'
import { defaultPrices } from './utils/materials'
import {
  contourCorners,
  contourFromHouse,
  createWall,
  deleteWall,
  exteriorContour,
  exteriorWalls,
  getWallAngle,
  getWallLength,
  houseFromPixels,
  interiorWalls,
  movePoint,
  pointPx,
  setPointLock,
  setWallAngle,
  setWallHeight,
  setWallLength,
  setWallThickness,
  validateContour,
  type HouseModel,
  type PlanCorner,
} from './model/HouseModel'
import { roofInputFromHouse } from './model/roofAdapter'
import { clampZoom, defaultView, zoomAt } from './utils/view'

let appliedSectionDefaults = false

export default function App() {
  const [houses, setHouses] = useState<HouseModel[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedWall, setSelectedWall] = useState<WallRef | null>(null)
  const [drawingPoints, setDrawingPoints] = useState<Point[]>([])
  const [cursor, setCursor] = useState<Point | null>(null)
  const [ortho, setOrtho] = useState(true)
  const [view, setView] = useState<ViewTransform>(defaultView)
  const [stage, setStage] = useState<AppStage>('contour')
  const [framingSettings, setFramingSettings] = useState<FramingSettings>(
    defaultFramingSettings,
  )
  const [roofSettings, setRoofSettings] = useState<RoofSettings>(defaultRoofSettings)
  const [showIso, setShowIso] = useState(true)
  const [showCeilingOnRoof, setShowCeilingOnRoof] = useState(true)
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null)
  const [ridgeEdit, setRidgeEdit] = useState<RidgeEdit | null>(null)
  const [ridgeTunes, setRidgeTunes] = useState<RidgeTune[]>([])
  const [ridgeEnds, setRidgeEnds] = useState<RidgeEndStretch[]>([])
  const [selectedRidge, setSelectedRidge] = useState<number | null>(null)
  const [extraHips, setExtraHips] = useState<number[]>([])
  const [nodeShifts, setNodeShifts] = useState<NodeShift[]>([])
  const [addedTimber, setAddedTimber] = useState<AddedTimber[]>([])
  const [selectedNode, setSelectedNode] = useState<Point | null>(null)
  const [addMode, setAddMode] = useState<'ridge' | 'rafter' | null>(null)
  const [show3d, setShow3d] = useState(false)
  const [sections, setSections] = useState(defaultSections)
  const [prices, setPrices] = useState(defaultPrices)
  const stored = sections as Partial<MaterialSections>
  if (!appliedSectionDefaults) {
    appliedSectionDefaults = true
    const ridge = stored.ridge
    const hip = stored.hip
    const jack = stored.jack
    const ridgeWasWide = ridge != null && ridge.thicknessMm === 50 && ridge.widthMm === 200
    const hipWasDeep = hip != null && hip.thicknessMm === 60 && hip.widthMm === 200
    const jackWasWide = jack != null && jack.thicknessMm === 50 && jack.widthMm === 160
    if (!stored.fascia || ridgeWasWide || hipWasDeep || jackWasWide) {
      const base = defaultSections()
      setSections({
        ...base,
        ...stored,
        jack: jackWasWide ? { thicknessMm: 50, widthMm: 150 } : (jack ?? base.jack),
        fascia: stored.fascia ?? { thicknessMm: 25, widthMm: 150 },
        ridge: ridgeWasWide ? { thicknessMm: 50, widthMm: 150 } : (ridge ?? base.ridge),
        hip: hipWasDeep ? { thicknessMm: 50, widthMm: 150 } : (hip ?? base.hip),
      })
    }
  }
  const [drawingSheet, setDrawingSheet] = useState<DrawingSheet>('plan')
  const [drawing3d, setDrawing3d] = useState(false)
  const [fitTick, setFitTick] = useState(0)
  const [lengthDraft, setLengthDraft] = useState('')
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null)
  const [interiorFrom, setInteriorFrom] = useState<string | null>(null)
  const [segmentDraft, setSegmentDraft] = useState('')

  const contours = useMemo(
    () =>
      houses.flatMap((house) => {
        const contour = contourFromHouse(house)
        return contour ? [contour] : []
      }),
    [houses],
  )
  const interiorSegments = useMemo(
    () =>
      houses.flatMap((house) =>
        interiorWalls(house).flatMap((wall) => {
          const start = pointPx(house, wall.startPointId)
          const end = pointPx(house, wall.endPointId)
          return start && end ? [{ start, end }] : []
        }),
      ),
    [houses],
  )

  const selected = contours.find((c) => c.id === selectedId) ?? null
  const framingTarget =
    selected?.closed
      ? selected
      : contours.find((c) => c.closed) ?? null

  const walls = selected ? getWallsOutward(selected) : []
  const gableEnds =
    roofSettings.mode === 'gable' && framingTarget
      ? gableEndIndices(framingTarget.points, roofSettings.gableWall ?? null)
      : []
  const activeWall =
    selectedWall && selected && selectedWall.contourId === selected.id
      ? walls.find((w) => w.index === selectedWall.wallIndex) ?? null
      : null
  const plan = selected ? (houses.find((house) => house.id === selected.id) ?? null) : null
  const ringWalls = plan ? exteriorWalls(plan) : []
  const planCorners = plan ? contourCorners(plan) : []
  const activePlanWall = activeWall ? (ringWalls[activeWall.index] ?? null) : null
  const startCorner = planCorners.find((corner) => corner.pointId === activePlanWall?.startPointId) ?? null
  const endCorner = planCorners.find((corner) => corner.pointId === activePlanWall?.endPointId) ?? null
  const selectedPoint = plan?.points.find((point) => point.id === selectedPointId) ?? null
  const planErrors =
    plan && exteriorContour(plan) ? validateContour(plan, exteriorContour(plan)!.id) : []
  const activeLengthMm = activePlanWall && plan ? Math.round(getWallLength(plan, activePlanWall.id)) : 0
  useEffect(() => {
    setLengthDraft(activePlanWall ? String(activeLengthMm) : '')
  }, [selected?.id, activePlanWall?.id, activeLengthMm])

  const resetRoofEdits = () => {
    setRidgeEdit(null)
    setRidgeTunes([])
    setRidgeEnds([])
    setSelectedRidge(null)
    setExtraHips([])
    setNodeShifts([])
    setAddedTimber([])
    setSelectedNode(null)
    setAddMode(null)
    setSelectedMemberId(null)
  }

  const updatePlan = (next: HouseModel | null) => {
    if (!selected || !next || next === plan) return
    setHouses((prev) => prev.map((house) => (house.id === selected.id ? next : house)))
    resetRoofEdits()
  }

  const commitWallLength = (wallIndex: number, raw: string) => {
    if (!plan) return
    const wall = ringWalls[wallIndex]
    if (!wall) return
    const mm = Number(raw.replace(',', '.').trim())
    const next = setWallLength(plan, wall.id, mm)
    if (next === plan) {
      if (activePlanWall?.id === wall.id) setLengthDraft(String(Math.round(getWallLength(plan, wall.id))))
      return
    }
    updatePlan(next)
  }

  const isDrawing = drawingPoints.length > 0
  const hasClosed = contours.some((c) => c.closed)

  const framing = useMemo(() => {
    if (!framingTarget) return null
    if (stage === 'framing') return buildFramingLayout(framingTarget, framingSettings)
    if (stage === 'roof' && showCeilingOnRoof) {
      return buildFramingLayout(framingTarget, {
        ...framingSettings,
        showMauerlat: false,
        showBeams: true,
      })
    }
    return null
  }, [stage, framingTarget, framingSettings, showCeilingOnRoof])

  const roofStage = stage === 'roof' || stage === 'drawing'
  const baseRoof = useMemo(() => {
    if (!roofStage || !framingTarget) return null
    const house = houses.find((item) => item.id === framingTarget.id)
    const input = house ? roofInputFromHouse(house, roofSettings) : null
    return buildRoof(input?.points ?? framingTarget.points, input?.settings ?? roofSettings)
  }, [roofStage, framingTarget, roofSettings, houses])

  const tunedRoof = useMemo(
    () => (baseRoof ? applyRidgeTunes(baseRoof, ridgeTunes) : null),
    [baseRoof, ridgeTunes],
  )
  const stretchedRoof = useMemo(
    () => (tunedRoof ? applyRidgeEnds(tunedRoof, ridgeEnds) : null),
    [tunedRoof, ridgeEnds],
  )
  const editedRoof = useMemo(
    () => (stretchedRoof ? applyRidgeEdit(stretchedRoof, ridgeEdit) : null),
    [stretchedRoof, ridgeEdit],
  )
  const roof = useMemo(() => {
    if (!editedRoof) return null
    const joined = withAddedMembers(withCornerHips(editedRoof, extraHips), addedTimber)
    return applyNodeShifts(joined, nodeShifts)
  }, [editedRoof, extraHips, addedTimber, nodeShifts])
  const nodes = useMemo(() => (roof ? roofNodes(roof) : []), [roof])

  const ceilingBeams = useMemo(() => {
    if (!roofStage || !framingTarget) return []
    return buildFramingLayout(framingTarget, {
      ...framingSettings,
      showMauerlat: false,
      showBeams: true,
    }).beams
  }, [roofStage, framingTarget, framingSettings])
  const schedule = useMemo(
    () => (roof?.ok ? buildSchedule(roof, ceilingBeams, sections) : { rows: [], markById: new Map<string, string>() }),
    [roof, ceilingBeams, sections],
  )
  const drawingRidges = roof?.ok ? numberedRidges(roof) : []
  const drawingRidge =
    drawingRidges.find((row) => row.index === selectedRidge) ?? drawingRidges[0] ?? null

  useEffect(() => {
    setRidgeEdit(null)
    setRidgeTunes([])
    setRidgeEnds([])
    setSelectedRidge(null)
    setExtraHips([])
    setNodeShifts([])
    setAddedTimber([])
    setSelectedNode(null)
    setAddMode(null)
  }, [framingTarget?.id])

  const selectedMember =
    roof?.members.find((m) => m.id === selectedMemberId) ?? null

  const summary = framing
    ? framingSummary(framing, framingSettings)
    : null
  const ridgeRows = roof?.ok ? numberedRidges(roof) : []
  const activeRidge =
    ridgeRows.find((row) => row.index === selectedRidge) ?? ridgeRows[0] ?? null
  const activeTune = activeRidge
    ? ridgeTunes.find((tune) => tune.index === activeRidge.index)
    : undefined
  const activePitch = activeTune?.pitchDeg ?? roof?.pitchDeg ?? roofSettings.pitchDeg
  const activeHeight = activeTune?.heightM ?? activeRidge?.heightM ?? 0

  const activeEnds = activeRidge
    ? (ridgeEnds.find((stretch) => stretch.index === activeRidge.index) ?? {
        index: activeRidge.index,
        endA: 0,
        endB: 0,
      })
    : null

  const setRidgeEnd = (end: 'a' | 'b', meters: number) => {
    if (!activeRidge) return
    const index = activeRidge.index
    const clamped = Math.min(6, Math.max(-3, meters))
    setSelectedRidge(index)
    setRidgeEnds((prev) => {
      const existing = prev.find((stretch) => stretch.index === index) ?? {
        index,
        endA: 0,
        endB: 0,
      }
      const next = { ...existing, [end === 'a' ? 'endA' : 'endB']: clamped }
      return [...prev.filter((stretch) => stretch.index !== index), next]
    })
  }

  const setRidgeTune = (patch: Partial<Pick<RidgeTune, 'pitchDeg' | 'heightM'>>) => {
    if (!activeRidge || !roof) return
    const index = activeRidge.index
    setSelectedRidge(index)
    setRidgeTunes((prev) => {
      const existing = prev.find((tune) => tune.index === index)
      const base: RidgeTune = existing ?? {
        index,
        pitchDeg: roof.pitchDeg,
        heightM: activeRidge.heightM,
      }
      return [...prev.filter((tune) => tune.index !== index), { ...base, ...patch }]
    })
  }

  const selectContour = (id: string | null) => {
    setSelectedId(id)
    setSelectedWall(null)
  }

  const screenPxPerMeter = Math.round(PX_PER_METER * view.zoom)
  const zoomPercent = Math.round(view.zoom * 100)

  const nudgeZoom = (dir: 1 | -1) => {
    setView((v) =>
      zoomAt(v, v.zoom + dir * ZOOM_STEP, {
        x: window.innerWidth * 0.35,
        y: window.innerHeight * 0.45,
      }),
    )
  }

  const resetView = () => setView(defaultView())

  const patchFraming = (patch: Partial<FramingSettings>) => {
    setFramingSettings((prev) => ({ ...prev, ...patch }))
  }

  const goFraming = () => {
    if (!hasClosed) return
    setDrawingPoints([])
    setCursor(null)
    if (!selectedId && framingTarget) setSelectedId(framingTarget.id)
    setStage('framing')
  }

  const goContour = () => setStage('contour')

  const goRoof = () => {
    if (!hasClosed) return
    setDrawingPoints([])
    setCursor(null)
    if (!selectedId && framingTarget) setSelectedId(framingTarget.id)
    setStage('roof')
  }

  const goDrawing = () => {
    if (!hasClosed) return
    setDrawingPoints([])
    setCursor(null)
    if (!selectedId && framingTarget) setSelectedId(framingTarget.id)
    setStage('drawing')
    setFitTick((tick) => tick + 1)
  }

  const patchRoof = (patch: Partial<RoofSettings>) => {
    setRoofSettings((prev) => ({ ...prev, ...patch }))
  }

  const toggleBayWall = (index: number) => {
    const current = roofSettings.bayWalls ?? []
    const bayWalls = current.includes(index)
      ? current.filter((item) => item !== index)
      : [...current, index]
    setRidgeEdit(null)
    setRidgeTunes([])
    setRidgeEnds([])
    setSelectedRidge(null)
    patchRoof({ bayWalls })
  }

  const chooseRoofMode = (patch: Partial<RoofSettings>) => {
    setRidgeEdit(null)
    setRidgeTunes([])
    setRidgeEnds([])
    setSelectedRidge(null)
    setExtraHips([])
    setNodeShifts([])
    patchRoof(patch)
  }

  const undoPoint = () => {
    setDrawingPoints((prev) => prev.slice(0, -1))
  }

  const cancelDrawing = () => {
    setDrawingPoints([])
    setCursor(null)
  }

  const rememberHouse = (points: Point[]) => {
    if (points.length < 3) return
    const house = houseFromPixels(createId(), points, true)
    if (!exteriorContour(house)) return
    setHouses((prev) => [...prev, house])
    setDrawingPoints([])
    setCursor(null)
    setSelectedId(house.id)
    setSelectedWall(null)
    setSelectedPointId(null)
  }

  const closeDrawing = () => {
    rememberHouse(drawingPoints)
  }

  const extendDrawing = (raw: string) => {
    const mm = Number(raw.replace(',', '.').trim())
    if (drawingPoints.length < 1 || !Number.isFinite(mm) || mm < 200 || mm > 200000) return
    const last = drawingPoints[drawingPoints.length - 1]
    const prev = drawingPoints.length >= 2 ? drawingPoints[drawingPoints.length - 2] : null
    let ux = 1
    let uy = 0
    if (prev) {
      const dx = last.x - prev.x
      const dy = last.y - prev.y
      if (Math.abs(dx) >= Math.abs(dy)) {
        ux = Math.sign(dx) || 1
        uy = 0
      } else {
        ux = 0
        uy = Math.sign(dy) || 1
      }
    }
    const step = (mm / 1000) * PX_PER_METER
    setDrawingPoints((points) => [...points, { x: last.x + ux * step, y: last.y + uy * step }])
    setSegmentDraft('')
  }

  const deleteSelected = () => {
    if (!selectedId) return
    setHouses((prev) => prev.filter((house) => house.id !== selectedId))
    setSelectedId(null)
    setSelectedWall(null)
    setSelectedPointId(null)
  }

  const clearAll = () => {
    setHouses([])
    setSelectedId(null)
    setSelectedWall(null)
    setSelectedPointId(null)
    setDrawingPoints([])
    setCursor(null)
    setStage('contour')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

      if (e.key === 'Escape') {
        if (drawingPoints.length > 0) {
          setDrawingPoints([])
          setCursor(null)
        } else {
          setSelectedId(null)
          setSelectedWall(null)
        }
      }
      if ((e.key === 'Backspace' || e.key === 'Delete') && drawingPoints.length > 0) {
        e.preventDefault()
        setDrawingPoints((prev) => prev.slice(0, -1))
      }
      if (e.key === 'Enter' && drawingPoints.length >= 3) {
        e.preventDefault()
        closeDrawing()
      }
      if (e.key.toLowerCase() === 'o' && !e.ctrlKey && !e.metaKey) {
        setOrtho((v) => !v)
      }
      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        setView((v) =>
          zoomAt(v, clampZoom(v.zoom + ZOOM_STEP), {
            x: window.innerWidth * 0.35,
            y: window.innerHeight * 0.45,
          }),
        )
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        setView((v) =>
          zoomAt(v, clampZoom(v.zoom - ZOOM_STEP), {
            x: window.innerWidth * 0.35,
            y: window.innerHeight * 0.45,
          }),
        )
      }
      if (e.key === '0' && !e.ctrlKey && !e.metaKey) {
        resetView()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawingPoints])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-block">
          <p className="brand">vayROOF</p>
          <p className="brand-sub">план дома → план крыши</p>
        </div>

        <div className="toolbar">
          <div className="stage-tabs">
            <button
              type="button"
              className={stage === 'contour' ? 'btn' : 'btn ghost'}
              onClick={goContour}
            >
              1. Контур
            </button>
            <button
              type="button"
              className={stage === 'framing' ? 'btn' : 'btn ghost'}
              onClick={goFraming}
              disabled={!hasClosed}
              title={hasClosed ? 'Мауэрлат и балки' : 'Сначала замкните контур'}
            >
              2. Каркас
            </button>
            <button
              type="button"
              className={stage === 'roof' ? 'btn' : 'btn ghost'}
              onClick={goRoof}
              disabled={!hasClosed}
              title={hasClosed ? 'Крыша из контура' : 'Сначала замкните контур'}
            >
              3. Крыша
            </button>
            <button
              type="button"
              className={stage === 'drawing' ? 'btn' : 'btn ghost'}
              onClick={goDrawing}
              disabled={!hasClosed}
              title={hasClosed ? 'Рабочий чертёж' : 'Сначала замкните контур'}
            >
              4. Чертёж
            </button>
          </div>

          <div className="zoom-group" aria-label="Масштаб">
            <button
              type="button"
              className="btn ghost zoom-btn"
              onClick={() => nudgeZoom(-1)}
            >
              −
            </button>
            <span className="scale-chip">
              {zoomPercent}% · 1 м = {screenPxPerMeter} px
            </span>
            <button
              type="button"
              className="btn ghost zoom-btn"
              onClick={() => nudgeZoom(1)}
            >
              +
            </button>
            <button type="button" className="btn ghost" onClick={resetView}>
              100%
            </button>
          </div>

          {stage === 'contour' && (
            <>
              <button
                type="button"
                className={ortho ? 'btn' : 'btn ghost'}
                onClick={() => setOrtho((v) => !v)}
              >
                {ortho ? 'Орто: вкл' : 'Орто: выкл'}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={undoPoint}
                disabled={!isDrawing}
              >
                Отменить угол
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={closeDrawing}
                disabled={drawingPoints.length < 3}
              >
                Замкнуть
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={cancelDrawing}
                disabled={!isDrawing}
              >
                Сброс линии
              </button>
            </>
          )}

          <button
            type="button"
            className="btn ghost"
            onClick={deleteSelected}
            disabled={!selectedId || isDrawing}
          >
            Удалить
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={clearAll}
            disabled={contours.length === 0 && !isDrawing}
          >
            Очистить
          </button>
        </div>
      </header>

      <main className="workspace">
        <section className="stage">
          <div className="stage-head">
            <div>
              <h1>
                {stage === 'contour'
                  ? 'План дома'
                  : stage === 'framing'
                    ? 'Мауэрлат и балки'
                    : stage === 'drawing'
                      ? drawing3d
                        ? 'Модель крыши'
                        : drawingTitle(drawingSheet)
                      : show3d
                        ? 'Модель крыши'
                        : 'Крыша по плану'}
              </h1>
              <p>
                {stage === 'contour'
                  ? 'Рисуйте стены по одной. Ползунки снизу и справа листают чертёж, колесо — масштаб.'
                  : stage === 'framing'
                    ? 'По контуру — мауэрлат. Балки режутся по плану, выступ и шаг настраиваются.'
                    : stage === 'drawing'
                      ? 'Обзор крыши: стены, карниз и размеры снаружи. Клик по линии показывает привязки этой детали.'
                      : show3d
                        ? 'Стропила и угловые стоят на свесе балок. Высота и конёк — в панели справа.'
                        : 'Скаты, конёк, хребты и ендовы считаются из контура. Стропила — отдельные детали.'}
              </p>
            </div>
            {stage === 'drawing' && roof?.ok && (
              <div className="sheet-tabs">
                {(
                  [
                    ['walls', '1. Стены'],
                    ['plan', '2. Крыша'],
                    ['rafters', '3. Стропила'],
                    ['section', 'Разрез'],
                    ['spec', 'Спецификация'],
                    ['materials', 'Материал'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={!drawing3d && drawingSheet === id ? 'btn' : 'btn ghost'}
                    onClick={() => {
                      setDrawing3d(false)
                      setDrawingSheet(id)
                    }}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  className={drawing3d ? 'btn' : 'btn ghost'}
                  onClick={() => setDrawing3d(true)}
                >
                  3D
                </button>
              </div>
            )}
            {stage === 'roof' && roof?.ok && (
              <div className="seg">
                <button
                  type="button"
                  className={show3d ? 'btn ghost' : 'btn'}
                  onClick={() => setShow3d(false)}
                >
                  План
                </button>
                <button
                  type="button"
                  className={show3d ? 'btn' : 'btn ghost'}
                  onClick={() => setShow3d(true)}
                >
                  3D
                </button>
              </div>
            )}
          </div>
          {stage === 'drawing' && roof?.ok && drawing3d ? (
            <RoofScene
              roof={roof}
              beams={ceilingBeams}
              beamOverhangM={framingSettings.overhangM}
              sections={sections}
              selectedMemberId={selectedMemberId}
              onSelectMember={setSelectedMemberId}
              onSelectRidge={setSelectedRidge}
            />
          ) : stage === 'drawing' && roof?.ok ? (
            <DrawingBoard
              roof={roof}
              beams={ceilingBeams}
              marks={schedule.markById}
              rows={schedule.rows}
              sheet={drawingSheet}
              ridgeIndex={drawingRidge?.index ?? -1}
              eaveOverhangM={roofSettings.eaveOverhangM}
              beamOverhangM={framingSettings.overhangM}
              view={view}
              onViewChange={setView}
              fitTick={fitTick}
              sections={sections}
              onSectionsChange={setSections}
              prices={prices}
              onPricesChange={setPrices}
            />
          ) : show3d && stage === 'roof' && roof?.ok ? (
            <RoofScene
              roof={roof}
              beams={ceilingBeams}
              beamOverhangM={framingSettings.overhangM}
              sections={sections}
              selectedMemberId={selectedMemberId}
              onSelectMember={setSelectedMemberId}
              onSelectRidge={setSelectedRidge}
            />
          ) : (
          <FloorPlanCanvas
            contours={contours}
            selectedId={selectedId}
            selectedWall={selectedWall}
            gableWalls={gableEnds}
            bayWalls={roofSettings.bayWalls ?? []}
            ortho={ortho}
            allowDraw={stage === 'contour'}
            framing={framing}
            roof={roof}
            showIso={showIso && stage === 'roof'}
            selectedMemberId={selectedMemberId}
            ridgeEdit={ridgeEdit}
            view={view}
            drawingPoints={drawingPoints}
            cursor={cursor}
            onViewChange={setView}
            onDrawingPointsChange={setDrawingPoints}
            onCursorChange={setCursor}
            interiorSegments={interiorSegments}
            onContoursChange={(next) => {
              setHouses((prev) => {
                const known = new Set(prev.map((house) => house.id))
                const added = next
                  .filter((contour) => !known.has(contour.id) && contour.closed)
                  .map((contour) => houseFromPixels(contour.id, contour.points, true))
                  .filter((house) => exteriorContour(house))
                return added.length > 0 ? [...prev, ...added] : prev
              })
            }}
            onSelect={setSelectedId}
            onSelectWall={setSelectedWall}
            onSelectMember={setSelectedMemberId}
            onRidgeEdit={setRidgeEdit}
            selectedRidgeIndex={activeRidge?.index ?? -1}
            onSelectRidge={setSelectedRidge}
            ridgeEnds={ridgeEnds}
            onRidgeEnd={(index, end, meters) => {
              const clamped = Math.min(6, Math.max(-3, meters))
              setSelectedRidge(index)
              setRidgeEnds((prev) => {
                const existing = prev.find((stretch) => stretch.index === index) ?? {
                  index,
                  endA: 0,
                  endB: 0,
                }
                const next = { ...existing, [end === 'a' ? 'endA' : 'endB']: clamped }
                return [...prev.filter((stretch) => stretch.index !== index), next]
              })
            }}
            nodes={nodes}
            nodeShifts={nodeShifts}
            selectedNode={selectedNode}
            addMode={addMode}
            onSelectNode={setSelectedNode}
            onNodeShift={(shift) => {
              setNodeShifts((prev) => [
                ...prev.filter((item) => Math.hypot(item.x - shift.x, item.y - shift.y) > 6),
                shift,
              ])
            }}
            onPlaceAt={(point) => {
              if (!selectedNode || !addMode || !roof) return
              const snapped = nodes.find((node) => Math.hypot(node.x - point.x, node.y - point.y) < 16)
              const endAt = snapped ?? point
              const start = unshiftPoint(selectedNode, nodeShifts)
              const end = unshiftPoint(endAt, nodeShifts)
              if (Math.hypot(start.x - end.x, start.y - end.y) < 8) return
              const from = nodes.find(
                (node) => Math.hypot(node.x - selectedNode.x, node.y - selectedNode.y) < 8,
              )
              const z0 = from?.z ?? 0
              const z1 = addMode === 'ridge' ? (snapped?.z ?? z0) : (snapped?.z ?? 0)
              setAddedTimber((prev) => [
                ...prev,
                {
                  id: createId(),
                  type: addMode === 'ridge' ? 'ridge-board' : 'common-rafter',
                  start,
                  end,
                  z0,
                  z1,
                },
              ])
              setAddMode(null)
            }}
          />
          )}
        </section>

        <aside className="sidepanel">
          <div className="panel-block">
            <h2>Этапы</h2>
            <ol className="roadmap">
              <li className={stage === 'contour' ? 'active' : undefined}>
                Контур стен
              </li>
              <li className={stage === 'framing' ? 'active' : undefined}>
                Мауэрлат и балки
              </li>
              <li className={stage === 'roof' ? 'active' : undefined}>
                Крыша из контура
              </li>
              <li className={stage === 'drawing' ? 'active' : undefined}>Чертёж</li>
            </ol>
          </div>

          {stage === 'drawing' && roof?.ok && (
            <div className="panel-block">
              <h2>Лист</h2>
              <p className="panel-copy">
                Лист крыши показывает габарит и стены снаружи, в миллиметрах. Клик по коньку, хребту,
                ендове или стене открывает длину и привязки этой детали.
              </p>
              {drawingSheet === 'section' && drawingRidges.length > 0 && (
                <div className="ridge-picks">
                  {drawingRidges.map((row) => (
                    <button
                      key={row.index}
                      type="button"
                      className={row.index === drawingRidge?.index ? 'btn' : 'btn ghost'}
                      onClick={() => setSelectedRidge(row.index)}
                    >
                      {row.n}
                    </button>
                  ))}
                </div>
              )}
              {drawingSheet !== 'spec' && drawingSheet !== 'materials' && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setFitTick((tick) => tick + 1)}
                >
                  На лист
                </button>
              )}
              <ul className="stat-list">
                <li>
                  <span>Позиций</span>
                  <strong>{schedule.rows.length}</strong>
                </li>
                <li>
                  <span>Коньков</span>
                  <strong>{drawingRidges.length}</strong>
                </li>
              </ul>
            </div>
          )}

          {stage === 'framing' && (
            <div className="panel-block">
              <h2>Каркас</h2>
              <p className="panel-copy">
                Мауэрлат лежит по стенам. Потолочные балки идут поперёк с выступом
                за контур.
              </p>

              <div className="field-row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={framingSettings.showMauerlat}
                    onChange={(e) =>
                      patchFraming({ showMauerlat: e.target.checked })
                    }
                  />
                  Мауэрлат
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={framingSettings.showBeams}
                    onChange={(e) =>
                      patchFraming({ showBeams: e.target.checked })
                    }
                  />
                  Балки
                </label>
              </div>

              <label className="field">
                <span>Направление балок</span>
                <div className="seg">
                  <button
                    type="button"
                    className={
                      framingSettings.direction === 'horizontal'
                        ? 'btn'
                        : 'btn ghost'
                    }
                    onClick={() => patchFraming({ direction: 'horizontal' })}
                  >
                    ↔ по X
                  </button>
                  <button
                    type="button"
                    className={
                      framingSettings.direction === 'vertical'
                        ? 'btn'
                        : 'btn ghost'
                    }
                    onClick={() => patchFraming({ direction: 'vertical' })}
                  >
                    ↕ по Y
                  </button>
                </div>
              </label>

              <label className="field">
                <span>
                  Шаг между балками · {framingSettings.spacingM.toFixed(2)} м
                </span>
                <input
                  type="range"
                  min={0.3}
                  max={1.5}
                  step={0.05}
                  value={framingSettings.spacingM}
                  onChange={(e) =>
                    patchFraming({ spacingM: Number(e.target.value) })
                  }
                />
              </label>

              <label className="field">
                <span>
                  Выступ за стены · {framingSettings.overhangM.toFixed(2)} м
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={framingSettings.overhangM}
                  onChange={(e) =>
                    patchFraming({ overhangM: Number(e.target.value) })
                  }
                />
              </label>

              <label className="field">
                <span>
                  Смещение первого · {framingSettings.firstOffsetM.toFixed(2)} м
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.05}
                  value={framingSettings.firstOffsetM}
                  onChange={(e) =>
                    patchFraming({ firstOffsetM: Number(e.target.value) })
                  }
                />
              </label>

              {summary && (
                <ul className="stat-list">
                  <li>
                    <span>Мауэрлат</span>
                    <strong>
                      {summary.mauerlatCount} уч. · {formatMeters(summary.mauerlatM)}
                    </strong>
                  </li>
                  <li>
                    <span>Балки</span>
                    <strong>
                      {summary.beamCount} шт. · {formatMeters(summary.beamsM)}
                    </strong>
                  </li>
                </ul>
              )}
            </div>
          )}

          {stage === 'roof' && roof && (
            <div className="panel-block">
              <h2>Крыша</h2>
              <p className="panel-copy">
                {roof.modeUsed === 'gable'
                  ? gableEnds.length === 1
                    ? `Фронтон на стене С${gableEnds[0] + 1}. Конёк упирается только в этот торец, остальные стены остаются скатами.`
                    : 'Двускатная: конёк вдоль длинной стороны, торцы — щипцы. Стену фронтона выбирают на плане контура.'
                  : roof.analysis.reflexCount > 0
                    ? 'Вальмовая по контуру: во внутреннем угле — ендова, на выступах — хребты.'
                    : 'Вальмовая: скаты со всех стен, конёк там, где плоскости встречаются.'}
              </p>

              {!roof.ok && (
                <p className="panel-copy drawing-status">
                  {roof.errors.join(' ')}
                </p>
              )}

              <div className="seg roof-mode">
                <button
                  type="button"
                  className={roofSettings.mode === 'hip' ? 'btn' : 'btn ghost'}
                  onClick={() => chooseRoofMode({ mode: 'hip', gableWall: null })}
                >
                  Вальмовая
                </button>
                <button
                  type="button"
                  className={roofSettings.mode === 'gable' ? 'btn' : 'btn ghost'}
                  onClick={() => chooseRoofMode({ mode: 'gable' })}
                >
                  Двускатная
                </button>
              </div>

              <label className="field">
                <span>Общий уклон · {roofSettings.pitchDeg.toFixed(0)}°</span>
                <input
                  type="range"
                  min={12}
                  max={50}
                  step={1}
                  value={roofSettings.pitchDeg}
                  onChange={(e) => {
                    setRidgeTunes([])
                    setRidgeEnds([])
                    setRidgeEdit(null)
                    patchRoof({ pitchDeg: Number(e.target.value) })
                  }}
                />
              </label>
              {roof.ok && (
                <label className="field">
                  <span>
                    Общая высота · {formatMeters(baseRoof?.ridgeHeightM ?? roof.ridgeHeightM)}
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={5}
                    step={0.05}
                    value={Math.min(5, Math.max(0.4, baseRoof?.ridgeHeightM ?? roof.ridgeHeightM))}
                    onChange={(e) => {
                      const height = baseRoof?.ridgeHeightM ?? roof.ridgeHeightM
                      setRidgeTunes([])
                      setRidgeEnds([])
                      setRidgeEdit(null)
                      patchRoof({
                        pitchDeg: pitchForRidgeHeight(
                          roofSettings.pitchDeg,
                          height,
                          Number(e.target.value),
                        ),
                      })
                    }}
                  />
                </label>
              )}
              {roof.ok && ridgeRows.length > 0 && activeRidge && (
                <div className="node-tools">
                  <h2>Коньки</h2>
                  <div className="ridge-picks">
                    {ridgeRows.map((row) => (
                      <button
                        key={row.index}
                        type="button"
                        className={row.index === activeRidge.index ? 'btn' : 'btn ghost'}
                        onClick={() => setSelectedRidge(row.index)}
                      >
                        {row.n}
                      </button>
                    ))}
                  </div>
                  <label className="field">
                    <span>
                      Уклон конька {activeRidge.n} · {activePitch.toFixed(0)}° ·{' '}
                      {formatMeters(activeRidge.lengthM)}
                    </span>
                    <input
                      type="range"
                      min={12}
                      max={50}
                      step={1}
                      value={Math.min(50, Math.max(12, activePitch))}
                      onChange={(e) => setRidgeTune({ pitchDeg: Number(e.target.value) })}
                    />
                  </label>
                  <label className="field">
                    <span>
                      Высота конька {activeRidge.n} · {formatMeters(activeHeight)}
                    </span>
                    <input
                      type="range"
                      min={0.4}
                      max={5}
                      step={0.05}
                      value={Math.min(5, Math.max(0.4, activeHeight))}
                      onChange={(e) => setRidgeTune({ heightM: Number(e.target.value) })}
                    />
                  </label>
                  {activeEnds && (
                    <>
                      <label className="field">
                        <span>Конец 1 · {signedMeters(activeEnds.endA)}</span>
                        <input
                          type="range"
                          min={-3}
                          max={6}
                          step={0.05}
                          value={Math.min(6, Math.max(-3, activeEnds.endA))}
                          onChange={(e) => setRidgeEnd('a', Number(e.target.value))}
                        />
                      </label>
                      <label className="field">
                        <span>Конец 2 · {signedMeters(activeEnds.endB)}</span>
                        <input
                          type="range"
                          min={-3}
                          max={6}
                          step={0.05}
                          value={Math.min(6, Math.max(-3, activeEnds.endB))}
                          onChange={(e) => setRidgeEnd('b', Number(e.target.value))}
                        />
                      </label>
                    </>
                  )}
                  <p className="panel-copy">
                    Градус меняет длину от середины. Конец 1 и конец 2 удлиняются по
                    отдельности: второй конец остаётся на месте.
                  </p>
                </div>
              )}
              <label className="field">
                <span>
                  Свес карниза · {roofSettings.eaveOverhangM.toFixed(2)} м
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.05}
                  value={roofSettings.eaveOverhangM}
                  onChange={(e) =>
                    patchRoof({ eaveOverhangM: Number(e.target.value) })
                  }
                />
              </label>
              <label className="field">
                <span>
                  Шаг стропил · {roofSettings.rafterSpacingM.toFixed(2)} м
                </span>
                <input
                  type="range"
                  min={0.4}
                  max={1.2}
                  step={0.05}
                  value={roofSettings.rafterSpacingM}
                  onChange={(e) =>
                    patchRoof({ rafterSpacingM: Number(e.target.value) })
                  }
                />
              </label>

              <div className="field-row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={showIso}
                    onChange={(e) => setShowIso(e.target.checked)}
                  />
                  Изометрия
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={showCeilingOnRoof}
                    onChange={(e) => setShowCeilingOnRoof(e.target.checked)}
                  />
                  Потолочные балки
                </label>
              </div>

              {roof.ok && (
                <ul className="stat-list">
                  <li>
                    <span>Конёк</span>
                    <strong>
                      {formatMeters(sumLen(roof, 'ridge-board'))} · высота{' '}
                      {formatMeters(roof.ridgeHeightM)}
                    </strong>
                  </li>
                  <li>
                    <span>Накосные</span>
                    <strong>
                      {countOf(roof, 'hip-rafter')} · {formatMeters(sumLen(roof, 'hip-rafter'))}
                    </strong>
                  </li>
                  <li>
                    <span>Ендовы</span>
                    <strong>
                      {countOf(roof, 'valley-rafter')} ·{' '}
                      {formatMeters(sumLen(roof, 'valley-rafter'))}
                    </strong>
                  </li>
                  <li>
                    <span>Стропила</span>
                    <strong>
                      {countOf(roof, 'common-rafter') + countOf(roof, 'jack-rafter')} шт.
                    </strong>
                  </li>
                  <li>
                    <span>Углы плана</span>
                    <strong>
                      {roof.analysis.convexCount} выпукл. · {roof.analysis.reflexCount}{' '}
                      внутр.
                    </strong>
                  </li>
                </ul>
              )}

              {roof.ok && (
                <div className="node-tools">
                  <h2>Узлы</h2>
                  <p className="panel-copy">
                    {selectedNode
                      ? 'Узел выбран. Тяни его — стык едет вместе с досками. Кнопки ниже добавляют конёк или стропило от этого узла.'
                      : 'Клик по точке стыка выбирает узел. Открытый конец, где доска обрывается, отмечен рыжим.'}
                  </p>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={!selectedNode}
                    onClick={() => setAddMode((mode) => (mode === 'ridge' ? null : 'ridge'))}
                  >
                    {addMode === 'ridge' ? 'Кликните второй конец конька' : 'Добавить конёк'}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={!selectedNode}
                    onClick={() => setAddMode((mode) => (mode === 'rafter' ? null : 'rafter'))}
                  >
                    {addMode === 'rafter' ? 'Кликните второй конец стропила' : 'Добавить стропило'}
                  </button>
                  {(nodeShifts.length > 0 || addedTimber.length > 0) && (
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        setNodeShifts([])
                        setAddedTimber([])
                        setSelectedNode(null)
                        setAddMode(null)
                      }}
                    >
                      Сбросить узлы
                    </button>
                  )}
                </div>
              )}

              {roof.ok && (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={missingHipCorners(roof).length === 0}
                  onClick={() => {
                    const next = missingHipCorners(roof)[0]
                    if (next == null) return
                    setExtraHips((prev) => [...prev, next])
                  }}
                >
                  Добавить угловую
                </button>
              )}
              {roof.ok && (
                <p className="panel-copy muted">
                  {missingHipCorners(roof).length === 0
                    ? 'Угловые стоят на всех углах карниза.'
                    : `Свободных углов: ${missingHipCorners(roof).length}. Угловая идёт из угла карниза в конец конька.`}
                </p>
              )}

              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setRidgeEdit(null)
                  setRidgeTunes([])
                  setRidgeEnds([])
                  setSelectedRidge(null)
                }}
                disabled={!roof.ridgeEdited && ridgeTunes.length === 0 && ridgeEnds.length === 0}
              >
                Сбросить конёк
              </button>

              {roof.ridgeEdited && (
                <p className="panel-copy">
                  Конёк сдвинут. Хребты, ендовы и стропила перестроены за ним. Низ стропил остаётся на карнизе.
                </p>
              )}

              {roof.notes.map((note) => (
                <p key={note} className="panel-copy muted">
                  {note}
                </p>
              ))}
            </div>
          )}

          {stage === 'roof' && selectedMember && (
            <div className="panel-block">
              <h2>
                {selectedMember.type === 'ridge-board' && roof
                  ? ridgeHeading(roof, selectedMember)
                  : memberTitle(selectedMember.type)}
              </h2>
              <ul className="stat-list">
                <li>
                  <span>Длина</span>
                  <strong>{formatMeters(selectedMember.lengthM)}</strong>
                </li>
                <li>
                  <span>Уклон</span>
                  <strong>{selectedMember.slopeDeg.toFixed(1)}°</strong>
                </li>
                <li>
                  <span>Прямой рез</span>
                  <strong>{selectedMember.plumbCutDeg.toFixed(1)}°</strong>
                </li>
              </ul>
            </div>
          )}

          {stage === 'contour' && (
            <div className="panel-block">
              <h2>Как рисовать</h2>
              <ul className="help-list">
                <li>Клик — новый угол стены</li>
                <li>Клик по стене — половины до центра</li>
                <li>Замкните контур → этап «Каркас»</li>
                <li>Длину стены потом введите в миллиметрах</li>
              </ul>
            </div>
          )}

          <div className="panel-block">
            <h2>Контуры</h2>
            {isDrawing && (
              <p className="panel-copy drawing-status">
                Чертёж: {drawingPoints.length} углов
                {drawingPoints.length >= 2
                  ? ` · ${totalLengthLabel({ id: 'tmp', points: drawingPoints, closed: false })}`
                  : ''}
              </p>
            )}
            {isDrawing && drawingPoints.length >= 1 && (
              <label className="wall-size">
                <span>Дальше, мм</span>
                <input
                  value={segmentDraft}
                  inputMode="decimal"
                  aria-label="Длина следующей стены, мм"
                  onChange={(event) => setSegmentDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      extendDrawing(segmentDraft)
                    }
                  }}
                />
              </label>
            )}
            {contours.length === 0 && !isDrawing ? (
              <p className="panel-copy muted">Пока пусто — поставьте первый угол.</p>
            ) : (
              <ul className="room-list">
                {contours.map((contour, index) => (
                  <li key={contour.id}>
                    <button
                      type="button"
                      className={
                        contour.id === selectedId ? 'room-item active' : 'room-item'
                      }
                      onClick={() => selectContour(contour.id)}
                    >
                      <span>Контур {index + 1}</span>
                      <span>{totalLengthLabel(contour)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {stage === 'contour' && activeWall && activePlanWall && plan && (
            <div className="panel-block walls-panel">
              <h2>Стена {activePlanWall.id}</h2>
              <p className="panel-copy">Наружная. В крышу входит только этот контур.</p>
              <label className="wall-size">
                <span>Длина, мм</span>
                <input
                  value={lengthDraft}
                  inputMode="decimal"
                  onChange={(event) => setLengthDraft(event.target.value)}
                  onBlur={(event) => commitWallLength(activeWall.index, event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      commitWallLength(activeWall.index, event.currentTarget.value)
                    }
                  }}
                />
              </label>
              <label className="wall-size">
                <span>Угол, °</span>
                <input
                  key={`${activePlanWall.id}-angle-${Math.round(getWallAngle(plan, activePlanWall.id))}`}
                  defaultValue={String(Math.round(getWallAngle(plan, activePlanWall.id)))}
                  inputMode="decimal"
                  onBlur={(event) => {
                    const angle = Number(event.currentTarget.value.replace(',', '.'))
                    updatePlan(setWallAngle(plan, activePlanWall.id, angle))
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
              </label>
              <label className="wall-size">
                <span>Толщина, мм</span>
                <input
                  key={`${activePlanWall.id}-thick-${activePlanWall.thicknessMm}`}
                  defaultValue={String(activePlanWall.thicknessMm)}
                  inputMode="decimal"
                  onBlur={(event) =>
                    updatePlan(setWallThickness(plan, activePlanWall.id, Number(event.currentTarget.value)))
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
              </label>
              <label className="wall-size">
                <span>Высота, мм</span>
                <input
                  key={`${activePlanWall.id}-height-${activePlanWall.heightMm}`}
                  defaultValue={String(activePlanWall.heightMm)}
                  inputMode="decimal"
                  onBlur={(event) =>
                    updatePlan(setWallHeight(plan, activePlanWall.id, Number(event.currentTarget.value)))
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
              </label>
              <ul className="wall-list">
                <li>
                  <span className="wall-side">{activePlanWall.startPointId}</span>
                  <span className="wall-len">→ {activePlanWall.endPointId}</span>
                  <span className="wall-center">направление {Math.round(getWallAngle(plan, activePlanWall.id))}°</span>
                </li>
              </ul>
              {startCorner && <CornerRow corner={startCorner} />}
              {endCorner && <CornerRow corner={endCorner} />}
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  const removed = deleteWall(plan, activePlanWall.id)
                  if (removed.error) return
                  updatePlan(removed.model)
                  setSelectedWall(null)
                }}
              >
                Удалить стену
              </button>
              <button
                type="button"
                className={(roofSettings.bayWalls ?? []).includes(activeWall.index) ? 'btn' : 'btn ghost'}
                onClick={() => toggleBayWall(activeWall.index)}
              >
                {(roofSettings.bayWalls ?? []).includes(activeWall.index) ? 'Убрать эркер' : 'Эркер'}
              </button>
              <button
                type="button"
                className={gableEnds.includes(activeWall.index) ? 'btn' : 'btn ghost'}
                onClick={() => {
                  const marked = gableEnds.includes(activeWall.index)
                  chooseRoofMode(
                    marked
                      ? { mode: 'hip', gableWall: null }
                      : { mode: 'gable', gableWall: activeWall.index },
                  )
                }}
              >
                {gableEnds.includes(activeWall.index) ? 'Убрать фронтон' : 'Фронтон'}
              </button>
              <p className="panel-copy">
                Эркер держит конёк этой стены горизонтально. Фронтон убирает скат только с этой стены. Остальные углы поднимаются к своей высоте.
              </p>
            </div>
          )}

          {stage === 'contour' && selected && (
            <div className="panel-block walls-panel">
              <h2>Стены контура</h2>
              <p className="panel-copy">Нарисованный план правится длиной стены в миллиметрах. Прямой угол при этом остаётся прямым.</p>
              <ul className="wall-list">
                {walls.map((wall) => {
                  const named = ringWalls[wall.index]
                  const lengthMm = named && plan ? Math.round(getWallLength(plan, named.id)) : Math.round(wall.lengthM * 1000)
                  return (
                    <li key={wall.index} className="wall-edit">
                      <button
                        type="button"
                        className={
                          selectedWall?.wallIndex === wall.index &&
                          selectedWall.contourId === selected.id
                            ? 'wall-pick active'
                            : 'wall-pick'
                        }
                        onClick={() =>
                          setSelectedWall({
                            contourId: selected.id,
                            wallIndex: wall.index,
                          })
                        }
                      >
                        <span className="wall-side">
                          {named?.id ?? `W-${wall.index + 1}`}
                          {gableEnds.includes(wall.index) ? ' · фронтон' : ''}
                          {(roofSettings.bayWalls ?? []).includes(wall.index) ? ' · эркер' : ''}
                        </span>
                        <span className="wall-center">
                          {named?.startPointId} → {named?.endPointId}
                        </span>
                      </button>
                      <label className="wall-size">
                        <span>мм</span>
                        <input
                          key={`${selected.id}-${wall.index}-${lengthMm}`}
                          defaultValue={String(lengthMm)}
                          inputMode="decimal"
                          aria-label={`${named?.id ?? 'Стена'} длина, мм`}
                          onFocus={() =>
                            setSelectedWall({
                              contourId: selected.id,
                              wallIndex: wall.index,
                            })
                          }
                          onBlur={(event) => commitWallLength(wall.index, event.currentTarget.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              commitWallLength(wall.index, event.currentTarget.value)
                            }
                          }}
                        />
                      </label>
                    </li>
                  )
                })}
              </ul>
              {plan && (
                <>
                  <h2>Точки</h2>
                  <ul className="wall-list">
                    {planCorners.map((corner) => (
                      <li key={corner.pointId}>
                        <button
                          type="button"
                          className={selectedPointId === corner.pointId ? 'wall-pick active' : 'wall-pick'}
                          onClick={() => {
                            setSelectedPointId(corner.pointId)
                            if (interiorFrom && interiorFrom !== corner.pointId) {
                              const linked = createWall(plan, interiorFrom, corner.pointId, 'interior')
                              if (!('error' in linked)) updatePlan(linked.model)
                              setInteriorFrom(null)
                            }
                          }}
                        >
                          <span className="wall-side">{corner.pointId}</span>
                          <span className="wall-center">
                            X {Math.round(corner.xMm)} · Y {Math.round(corner.yMm)}
                            {corner.interiorDeg != null ? ` · ${formatAngle(corner.interiorDeg)}` : ''}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {selectedPoint && (
                    <div>
                      <label className="wall-size">
                        <span>X, мм</span>
                        <input
                          key={`${selectedPoint.id}-x-${Math.round(selectedPoint.xMm)}`}
                          defaultValue={String(Math.round(selectedPoint.xMm))}
                          inputMode="decimal"
                          disabled={selectedPoint.lockedX}
                          onBlur={(event) =>
                            updatePlan(movePoint(plan, selectedPoint.id, Number(event.currentTarget.value), selectedPoint.yMm))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur()
                          }}
                        />
                      </label>
                      <label className="wall-size">
                        <span>Y, мм</span>
                        <input
                          key={`${selectedPoint.id}-y-${Math.round(selectedPoint.yMm)}`}
                          defaultValue={String(Math.round(selectedPoint.yMm))}
                          inputMode="decimal"
                          disabled={selectedPoint.lockedY}
                          onBlur={(event) =>
                            updatePlan(movePoint(plan, selectedPoint.id, selectedPoint.xMm, Number(event.currentTarget.value)))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur()
                          }}
                        />
                      </label>
                      <button type="button" className="btn ghost" onClick={() => updatePlan(setPointLock(plan, selectedPoint.id, 'x', !selectedPoint.lockedX))}>
                        {selectedPoint.lockedX ? 'Снять фиксацию X' : 'Зафиксировать X'}
                      </button>
                      <button type="button" className="btn ghost" onClick={() => updatePlan(setPointLock(plan, selectedPoint.id, 'y', !selectedPoint.lockedY))}>
                        {selectedPoint.lockedY ? 'Снять фиксацию Y' : 'Зафиксировать Y'}
                      </button>
                      <button
                        type="button"
                        className={interiorFrom === selectedPoint.id ? 'btn' : 'btn ghost'}
                        onClick={() => setInteriorFrom(interiorFrom === selectedPoint.id ? null : selectedPoint.id)}
                      >
                        {interiorFrom === selectedPoint.id ? 'Выберите вторую точку' : 'Внутренняя стена отсюда'}
                      </button>
                    </div>
                  )}
                  {planErrors.length > 0 &&
                    planErrors.map((error) => (
                      <p key={error} className="panel-copy">
                        {error}
                      </p>
                    ))}
                  {interiorWalls(plan).length > 0 && (
                    <p className="panel-copy">
                      Внутренние стены: {interiorWalls(plan).map((wall) => wall.id).join(', ')}. В крышу они не входят.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </aside>
      </main>
    </div>
  )
}

function drawingTitle(sheet: DrawingSheet): string {
  if (sheet === 'walls') return 'План стен'
  if (sheet === 'plan') return 'План крыши'
  if (sheet === 'rafters') return 'План стропил'
  if (sheet === 'section') return 'Разрез'
  if (sheet === 'materials') return 'Материал'
  return 'Спецификация'
}

function CornerRow({ corner }: { corner: PlanCorner }) {
  return (
    <ul className="wall-list">
      <li>
        <span className="wall-side">{corner.pointId}</span>
        <span className="wall-len">
          X {Math.round(corner.xMm)} · Y {Math.round(corner.yMm)}
        </span>
        <span className="wall-center">
          {corner.interiorDeg == null
            ? 'открытый конец'
            : `внутри ${formatAngle(corner.interiorDeg)} · снаружи ${formatAngle(corner.exteriorDeg ?? 0)} · ${corner.prevWallId ?? '—'} и ${corner.nextWallId ?? '—'}`}
        </span>
      </li>
    </ul>
  )
}

function formatAngle(degrees: number): string {
  const rounded = Math.round(degrees * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}°` : `${rounded.toFixed(1)}°`
}

function signedMeters(meters: number): string {
  if (Math.abs(meters) < 0.05) return '0 м'
  const text = formatMeters(Math.abs(meters))
  return meters > 0 ? `+${text}` : `−${text}`
}

function ridgeHeading(roof: RoofModel, member: { start: { x: number; y: number }; end: { x: number; y: number } }) {
  const ridge = ridgeIdentity(roof, member.start, member.end)
  return ridge ? `Конёк ${ridge.n}` : 'Коньковая доска'
}

function countOf(roof: RoofModel, type: TimberType): number {
  return roof.members.filter((m) => m.type === type).length
}

function sumLen(roof: RoofModel, type: TimberType): number {
  return roof.members
    .filter((m) => m.type === type)
    .reduce((sum, m) => sum + m.lengthM, 0)
}
