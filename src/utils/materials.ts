import type { BeamSegment, Point } from '../types'
import { PX_PER_METER } from '../types'
import {
  edgeLengthsM,
  facePitchDeg,
  formatSection,
  sectionKeyFor,
  type MaterialSections,
  type SectionKey,
  type SectionMm,
} from './drawing'
import type { RoofModel, TimberType } from './roof'
import { memberTitle } from './roof'

export type MaterialOptions = {
  /** Stock board length, meters. A piece longer than this is counted as several boards. */
  stockLengthM: number
  /** Batten spacing measured up the slope, meters. */
  battenSpacingM: number
  /** Extra percent on board counts and on the order area. The fact area stays exact. */
  wastePercent: number
}

export type MaterialLine = {
  key: SectionKey
  name: string
  section: string
  pieces: number
  lengthM: number
  boards: number
  volumeM3: number
}

export type SlopeArea = {
  n: number
  pitchDeg: number
  planM2: number
  slopeM2: number
}

export type MaterialTakeoff = {
  lines: MaterialLine[]
  wallM2: number
  planM2: number
  slopeM2: number
  slopes: SlopeArea[]
  battenM: number
  battenBoards: number
  orderM2: number
  volumeM3: number
}

const TIMBER_ORDER: TimberType[] = [
  'mauerlat',
  'ridge-board',
  'hip-rafter',
  'valley-rafter',
  'common-rafter',
  'jack-rafter',
  'verge-rafter',
]

export function defaultMaterialOptions(): MaterialOptions {
  return { stockLengthM: 6, battenSpacingM: 0.3, wastePercent: 10 }
}

export function formatArea(m2: number): string {
  return `${m2.toFixed(2).replace('.', ',')} м²`
}

export function formatVolume(m3: number): string {
  return `${m3.toFixed(3).replace('.', ',')} м³`
}

export type MaterialPrices = Record<SectionKey, number>

export function defaultPrices(): MaterialPrices {
  return {
    mauerlat: 0,
    beam: 0,
    ridge: 0,
    hip: 0,
    valley: 0,
    common: 0,
    jack: 0,
    verge: 0,
    fascia: 0,
    batten: 0,
  }
}

export function samePrice(price: number): MaterialPrices {
  const next = defaultPrices()
  for (const key of Object.keys(next) as SectionKey[]) next[key] = price
  return next
}

export function materialCost(lines: MaterialLine[], prices: MaterialPrices): number {
  return lines.reduce((sum, line) => sum + line.volumeM3 * (prices[line.key] ?? 0), 0)
}

/** Keep each detail's share and make the money total equal the typed sum. */
export function pricesForTotal(lines: MaterialLine[], prices: MaterialPrices, total: number): MaterialPrices {
  const next = { ...prices }
  const current = materialCost(lines, prices)
  const volume = lines.reduce((sum, line) => sum + line.volumeM3, 0)
  if (current > 0.01) {
    const scale = total / current
    for (const line of lines) next[line.key] = (prices[line.key] ?? 0) * scale
    return next
  }
  const price = volume > 0 ? total / volume : 0
  for (const line of lines) next[line.key] = price
  return next
}

export function formatMoney(amount: number): string {
  const rounded = Math.round(amount)
  const body = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${rounded < 0 ? '−' : ''}${body} ₽`
}

/** Areas and board counts taken from the same roof the drawing uses. */
export function buildMaterialTakeoff(
  model: RoofModel,
  beams: BeamSegment[],
  options: MaterialOptions,
  sections: MaterialSections,
): MaterialTakeoff {
  const stock = Math.max(0.5, options.stockLengthM)
  const waste = Math.max(0, options.wastePercent) / 100
  const lines: MaterialLine[] = []
  for (const type of TIMBER_ORDER) {
    const pieces = model.members.filter((member) => member.type === type && member.lengthM >= 0.05)
    const key = sectionKeyFor(type)
    const line = lineFrom(key, memberTitle(type), sections[key], pieces.map((member) => member.lengthM), stock, waste)
    if (line) lines.push(line)
  }
  const beamLine = lineFrom(
    'beam',
    'Напольные балки',
    sections.beam,
    beams.map((beam) => beam.lengthM).filter((length) => length >= 0.05),
    stock,
    waste,
  )
  if (beamLine) lines.splice(1, 0, beamLine)
  const fasciaLine = lineFrom('fascia', 'Лобовая доска', sections.fascia, edgeLengthsM(model.eave), stock, waste)
  if (fasciaLine) lines.splice(beamLine ? 2 : 1, 0, fasciaLine)

  const slopes = slopeAreas(model)
  const slopeM2 = slopes.reduce((sum, slope) => sum + slope.slopeM2, 0)
  const spacing = Math.max(0.05, options.battenSpacingM)
  const battenM = slopeM2 / spacing
  const battenBoards = Math.ceil((battenM / stock) * (1 + waste))
  const batten = lineFrom('batten', 'Обрешётка', sections.batten, battenRuns(battenM, stock), stock, waste)
  if (batten) {
    const area = (sections.batten.thicknessMm / 1000) * (sections.batten.widthMm / 1000)
    lines.push({
      ...batten,
      lengthM: battenM,
      boards: battenBoards,
      pieces: battenBoards,
      volumeM3: battenM * area,
    })
  }
  return {
    lines,
    wallM2: polygonAreaM2(model.walls),
    planM2: polygonAreaM2(model.eave),
    slopeM2,
    slopes,
    battenM,
    battenBoards,
    orderM2: slopeM2 * (1 + waste),
    volumeM3: lines.reduce((sum, line) => sum + line.volumeM3, 0),
  }
}

function slopeAreas(model: RoofModel): SlopeArea[] {
  return model.faces.map((face) => {
    const planM2 = polygonAreaM2(face.polygon)
    const pitchDeg = facePitchDeg(model, face.edgeIndex)
    const cos = Math.cos((pitchDeg * Math.PI) / 180)
    return {
      n: face.edgeIndex + 1,
      pitchDeg,
      planM2,
      slopeM2: cos > 0.2 ? planM2 / cos : planM2,
    }
  })
}

function battenRuns(lengthM: number, stock: number): number[] {
  if (lengthM < 0.05) return []
  const count = Math.max(1, Math.ceil(lengthM / stock))
  return Array.from({ length: count }, () => stock)
}

function lineFrom(
  key: SectionKey,
  name: string,
  size: SectionMm,
  lengths: number[],
  stock: number,
  waste: number,
): MaterialLine | null {
  if (lengths.length === 0) return null
  const lengthM = lengths.reduce((sum, length) => sum + length, 0)
  const rawBoards = lengths.reduce((sum, length) => sum + Math.max(1, Math.ceil(length / stock)), 0)
  return {
    key,
    name,
    section: formatSection(size),
    pieces: lengths.length,
    lengthM,
    boards: Math.ceil(rawBoards * (1 + waste)),
    volumeM3: lengthM * (size.thicknessMm / 1000) * (size.widthMm / 1000),
  }
}

function polygonAreaM2(poly: Point[]): number {
  if (poly.length < 3) return 0
  let sum = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2 / (PX_PER_METER * PX_PER_METER)
}
