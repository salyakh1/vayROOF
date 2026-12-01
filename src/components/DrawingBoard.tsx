import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react'
import type { BeamSegment, ViewTransform } from '../types'
import { ZOOM_STEP } from '../types'
import {
  formatDeg,
  formatDim,
  formatRun,
  type DrawingSheet,
  type MaterialSections,
  type ScheduleRow,
  type SectionKey,
} from '../utils/drawing'
import { drawRafterSheet, drawRoofSheet, drawSectionSheet, drawWallSheet, sheetTitle } from '../render/drawDrawing'
import { elementCard, hitGraphElement, type RoofModel } from '../utils/roof'
import {
  buildMaterialTakeoff,
  defaultMaterialOptions,
  defaultPrices,
  formatArea,
  formatMoney,
  formatVolume,
  materialCost,
  pricesForTotal,
  samePrice,
  type MaterialPrices,
} from '../utils/materials'
import { screenToWorld, zoomAt } from '../utils/view'

type Props = {
  roof: RoofModel
  beams: BeamSegment[]
  marks: Map<string, string>
  rows: ScheduleRow[]
  sheet: DrawingSheet
  ridgeIndex: number
  eaveOverhangM: number
  beamOverhangM: number
  view: ViewTransform
  onViewChange: (view: ViewTransform) => void
  fitTick: number
  sections: MaterialSections
  onSectionsChange: (sections: MaterialSections) => void
  prices: MaterialPrices
  onPricesChange: (prices: MaterialPrices) => void
}

export function DrawingBoard({
  roof,
  beams,
  marks,
  rows,
  sheet,
  ridgeIndex,
  eaveOverhangM,
  beamOverhangM,
  view,
  onViewChange,
  fitTick,
  sections,
  onSectionsChange,
  prices,
  onPricesChange,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 560 })
  const drag = useRef<{ x: number; y: number; panX: number; panY: number; moved: boolean } | null>(null)
  const userMoved = useRef(false)
  const seenTick = useRef(fitTick)
  const [hot, setHot] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      const bounds = el.getBoundingClientRect()
      setSize({ w: Math.max(1, bounds.width), h: Math.max(1, bounds.height) })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (seenTick.current !== fitTick) {
      seenTick.current = fitTick
      userMoved.current = false
    }
    if (userMoved.current || sheet === 'spec' || sheet === 'materials' || size.w < 20) return
    onViewChange(fitRoof(roof, size.w, size.h))
  }, [fitTick, sheet, size.w, size.h, roof, onViewChange])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || sheet === 'spec' || sheet === 'materials') return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(size.w * dpr)
    canvas.height = Math.round(size.h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#fbfcfa'
    ctx.fillRect(0, 0, size.w, size.h)
    ctx.save()
    ctx.translate(view.panX, view.panY)
    ctx.scale(view.zoom, view.zoom)
    if (sheet === 'walls') drawWallSheet(ctx, roof, view.zoom)
    if (sheet === 'plan') drawRoofSheet(ctx, roof, view.zoom, picked)
    if (sheet === 'rafters') drawRafterSheet(ctx, roof, beams, marks, view.zoom)
    if (sheet === 'section') {
      drawSectionSheet(ctx, roof, ridgeIndex, eaveOverhangM, beamOverhangM, view.zoom)
    }
    ctx.restore()
    ctx.fillStyle = '#14281f'
    ctx.font = '600 13px "DM Sans", system-ui, sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText(`vayROOF  ·  ${sheetTitle(sheet)}`, 16, size.h - 28)
    ctx.font = '12px "DM Sans", system-ui, sans-serif'
    ctx.fillStyle = '#2f6b54'
    ctx.fillText(
      sheet === 'walls'
        ? 'Слой 1. Стены, оси и размеры снаружи.'
        : sheet === 'plan'
          ? 'Обзор. Размеры снаружи, в миллиметрах. Клик по линии — привязки этой детали.'
          : sheet === 'rafters'
            ? 'Слой 3. Одна марка на группу одинаковых досок.'
            : 'Размеры с модели, точность 1 см. Три слоя и 3D — одна крыша.',
      16,
      size.h - 12,
    )
  }, [
    roof,
    beams,
    marks,
    sheet,
    ridgeIndex,
    eaveOverhangM,
    beamOverhangM,
    view,
    size,
    picked,
  ])

  const [materialOptions, setMaterialOptions] = useState(defaultMaterialOptions)
  const [sharedPrice, setSharedPrice] = useState(0)
  const takeoff = useMemo(
    () => (sheet === 'materials' ? buildMaterialTakeoff(roof, beams, materialOptions, sections) : null),
    [sheet, roof, beams, materialOptions, sections],
  )

  if (sheet === 'materials' && takeoff) {
    const setOption = (key: 'stockLengthM' | 'battenSpacingM' | 'wastePercent', value: number) => {
      if (!Number.isFinite(value)) return
      setMaterialOptions((prev) => ({ ...prev, [key]: value }))
    }
    const setSection = (key: SectionKey, field: 'thicknessMm' | 'widthMm', raw: string) => {
      const value = Number(raw)
      if (!Number.isFinite(value) || value <= 0) return
      onSectionsChange({
        ...sections,
        [key]: { ...sections[key], [field]: Math.min(400, Math.round(value)) },
      })
    }
    const totalMoney = materialCost(takeoff.lines, prices)
    const setLinePrice = (key: SectionKey, raw: string) => {
      const price = Number(raw)
      if (!Number.isFinite(price) || price < 0) return
      onPricesChange({ ...defaultPrices(), ...prices, [key]: price })
    }
    const setLineSum = (key: SectionKey, volumeM3: number, raw: string) => {
      const sum = Number(raw)
      if (!Number.isFinite(sum) || sum < 0) return
      const price = volumeM3 > 0.000001 ? sum / volumeM3 : 0
      onPricesChange({ ...defaultPrices(), ...prices, [key]: price })
    }
    const setTotal = (raw: string) => {
      const sum = Number(raw)
      if (!Number.isFinite(sum) || sum < 0) return
      onPricesChange(pricesForTotal(takeoff.lines, { ...defaultPrices(), ...prices }, sum))
    }
    return (
      <div className="spec-sheet">
        <header>
          <h2>Материал</h2>
          <p>
            Цифры сняты с этой крыши. Площадь скатов — по наклонной плоскости, её закрывает обрешётка и кровля.
            Доски посчитаны по длине заготовки: деталь длиннее заготовки берёт несколько штук. Сечение в миллиметрах
            меняет объём и ту же графу в спецификации. Цена задаётся за кубометр: общая раскладывается по деталям,
            сумма строки и общий итог правятся отдельно.
          </p>
        </header>
        <div className="material-controls">
          <label>
            Длина доски, м
            <input
              type="number"
              min={1}
              max={12}
              step={0.5}
              value={materialOptions.stockLengthM}
              onChange={(event) => setOption('stockLengthM', Number(event.target.value))}
            />
          </label>
          <label>
            Шаг обрешётки, м
            <input
              type="number"
              min={0.1}
              max={1}
              step={0.05}
              value={materialOptions.battenSpacingM}
              onChange={(event) => setOption('battenSpacingM', Number(event.target.value))}
            />
          </label>
          <label>
            Цена на все, ₽/м³
            <input
              type="number"
              min={0}
              step={100}
              value={sharedPrice}
              onChange={(event) => {
                const price = Number(event.target.value)
                if (!Number.isFinite(price) || price < 0) return
                setSharedPrice(price)
                onPricesChange({ ...defaultPrices(), ...prices, ...samePrice(price) })
              }}
            />
          </label>
          <label>
            Запас, %
            <input
              type="number"
              min={0}
              max={30}
              step={1}
              value={materialOptions.wastePercent}
              onChange={(event) => setOption('wastePercent', Number(event.target.value))}
            />
          </label>
        </div>
        <div className="material-cards">
          <article>
            <span>Скаты, по факту</span>
            <strong>{formatArea(takeoff.slopeM2)}</strong>
          </article>
          <article>
            <span>К заказу с запасом</span>
            <strong>{formatArea(takeoff.orderM2)}</strong>
          </article>
          <article>
            <span>План по карнизу</span>
            <strong>{formatArea(takeoff.planM2)}</strong>
          </article>
          <article className="material-total">
            <span>Общий объём</span>
            <strong>{formatVolume(takeoff.volumeM3)}</strong>
            <em>сумма колонки «Объём»</em>
          </article>
          <article className="material-total">
            <span>Общая сумма</span>
            <input
              type="number"
              min={0}
              step={100}
              aria-label="Общая сумма"
              value={moneyField(totalMoney)}
              onChange={(event) => setTotal(event.target.value)}
            />
            <em>{formatMoney(totalMoney)}</em>
          </article>
          <article>
            <span>Обрешётка</span>
            <strong>{formatRun(takeoff.battenM)}</strong>
            <em>{takeoff.battenBoards} досок по {formatRun(materialOptions.stockLengthM)}</em>
          </article>
        </div>
        <table>
          <thead>
            <tr>
              <th>Деталь</th>
              <th>Сечение</th>
              <th>Шт.</th>
              <th>Погонаж</th>
              <th>Досок</th>
              <th>Объём</th>
              <th>Цена, ₽/м³</th>
              <th>Сумма, ₽</th>
            </tr>
          </thead>
          <tbody>
            {takeoff.lines.map((line) => (
              <tr key={line.key}>
                <td>{line.name}</td>
                <td>
                  <span className="section-edit">
                    <input
                      type="number"
                      min={10}
                      max={400}
                      step={1}
                      aria-label={`${line.name}, толщина`}
                      value={sections[line.key].thicknessMm}
                      onChange={(e) => setSection(line.key, 'thicknessMm', e.target.value)}
                    />
                    <span>×</span>
                    <input
                      type="number"
                      min={10}
                      max={400}
                      step={1}
                      aria-label={`${line.name}, ширина`}
                      value={sections[line.key].widthMm}
                      onChange={(e) => setSection(line.key, 'widthMm', e.target.value)}
                    />
                  </span>
                </td>
                <td>{line.pieces}</td>
                <td>{formatRun(line.lengthM)}</td>
                <td>{line.boards}</td>
                <td>{formatVolume(line.volumeM3)}</td>
                <td>
                  <input
                    className="price-edit"
                    type="number"
                    min={0}
                    step={100}
                    aria-label={`${line.name}, цена за кубометр`}
                    value={moneyField(prices[line.key] ?? 0)}
                    onChange={(event) => setLinePrice(line.key, event.target.value)}
                  />
                </td>
                <td>
                  <input
                    className="price-edit"
                    type="number"
                    min={0}
                    step={100}
                    aria-label={`${line.name}, сумма`}
                    value={moneyField(line.volumeM3 * (prices[line.key] ?? 0))}
                    onChange={(event) => setLineSum(line.key, line.volumeM3, event.target.value)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Итого</td>
              <td />
              <td>{takeoff.lines.reduce((sum, line) => sum + line.pieces, 0)}</td>
              <td>{formatRun(takeoff.lines.reduce((sum, line) => sum + line.lengthM, 0))}</td>
              <td>{takeoff.lines.reduce((sum, line) => sum + line.boards, 0)}</td>
              <td>{formatVolume(takeoff.volumeM3)}</td>
              <td />
              <td>
                <input
                  className="price-edit"
                  type="number"
                  min={0}
                  step={100}
                  aria-label="Общая сумма в таблице"
                  value={moneyField(totalMoney)}
                  onChange={(event) => setTotal(event.target.value)}
                />
              </td>
            </tr>
          </tfoot>
        </table>
        <h3>По скатам</h3>
        <table>
          <thead>
            <tr>
              <th>Скат</th>
              <th>Уклон</th>
              <th>В плане</th>
              <th>По скату</th>
            </tr>
          </thead>
          <tbody>
            {takeoff.slopes.map((slope) => (
              <tr key={slope.n}>
                <td>{slope.n}</td>
                <td>{formatDeg(slope.pitchDeg)}</td>
                <td>{formatArea(slope.planM2)}</td>
                <td>{formatArea(slope.slopeM2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  if (sheet === 'spec') {
    return (
      <div className="spec-sheet">
        <header>
          <h2>Спецификация</h2>
          <p>
            Длина в таблице равна длине той же детали в 3D. Одинаковые доски собраны в одну позицию. Сечение берётся
            из вкладки «Материал».
          </p>
        </header>
        <table>
          <thead>
            <tr>
              <th>Марка</th>
              <th>Деталь</th>
              <th>Сечение</th>
              <th>Длина</th>
              <th>Шт.</th>
              <th>Уклон</th>
              <th>Примечание</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.mark}>
                <td>{row.mark}</td>
                <td>{row.title}</td>
                <td>{row.section}</td>
                <td>{formatDim(row.lengthCm / 100)}</td>
                <td>{row.qty}</td>
                <td>{row.slope}</td>
                <td>{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    userMoved.current = true
    const bounds = e.currentTarget.getBoundingClientRect()
    const anchor = { x: e.clientX - bounds.left, y: e.clientY - bounds.top }
    const factor = e.deltaY < 0 ? 1 + ZOOM_STEP * 0.7 : 1 - ZOOM_STEP * 0.7
    onViewChange(zoomAt(view, view.zoom * factor, anchor))
  }

  const worldAt = (clientX: number, clientY: number, canvas: HTMLCanvasElement) => {
    const bounds = canvas.getBoundingClientRect()
    return screenToWorld({ x: clientX - bounds.left, y: clientY - bounds.top }, view)
  }

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.button !== 1) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, panX: view.panX, panY: view.panY, moved: false }
  }

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (drag.current) {
      const dx = e.clientX - drag.current.x
      const dy = e.clientY - drag.current.y
      if (!drag.current.moved && Math.hypot(dx, dy) < 6) return
      drag.current.moved = true
      userMoved.current = true
      onViewChange({ ...view, panX: drag.current.panX + dx, panY: drag.current.panY + dy })
      return
    }
    if (sheet !== 'plan') {
      if (hot) setHot(false)
      return
    }
    const point = worldAt(e.clientX, e.clientY, e.currentTarget)
    setHot(hitGraphElement(roof, point, view.zoom) != null)
  }

  const onUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const moved = drag.current?.moved ?? false
    drag.current = null
    if (moved || sheet !== 'plan') return
    const point = worldAt(e.clientX, e.clientY, e.currentTarget)
    setPicked(hitGraphElement(roof, point, view.zoom))
  }

  const info = sheet === 'plan' && picked ? elementCard(roof, picked) : null

  return (
    <div ref={wrapRef} className="canvas-wrap drawing-wrap">
      <canvas
        ref={canvasRef}
        className="floor-canvas"
        style={{ cursor: hot ? 'pointer' : 'grab' }}
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => setHot(false)}
      />
      {info && (
        <aside className="part-card plan-card">
          <div className="plan-card-head">
            <h2>{info.title}</h2>
            <button type="button" onClick={() => setPicked(null)} aria-label="Закрыть">
              ×
            </button>
          </div>
          <ul>
            {info.rows.map((row, index) => (
              <li key={`${row.label}-${index}`}>
                <span>{row.label}</span>
                <strong>{row.value}</strong>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  )
}

export function fitRoof(roof: RoofModel, width: number, height: number): ViewTransform {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of [...roof.walls, ...roof.eave]) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  const pad = 140
  const w = Math.max(40, maxX - minX + pad * 2)
  const h = Math.max(40, maxY - minY + pad * 2)
  const zoom = Math.min(2.2, Math.max(0.35, Math.min((width - 24) / w, (height - 24) / h)))
  return {
    zoom,
    panX: width / 2 - ((minX + maxX) / 2) * zoom,
    panY: height / 2 - ((minY + maxY) / 2) * zoom,
  }
}

function moneyField(amount: number): string {
  if (!Number.isFinite(amount)) return '0'
  const rounded = Math.round(amount * 100) / 100
  return String(rounded)
}
