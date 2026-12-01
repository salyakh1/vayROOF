import { buildMaterialTakeoff, defaultPrices, materialCost, pricesForTotal } from './materials'
import { PX_PER_METER, type Contour } from '../types'
import {
  buildSchedule,
  defaultSections,
  describePlanHit,
  formatDim,
  formatRun,
  hitPlan,
  hitSlope,
  numberedSlopes,
  planGraphics,
  ridgeSetbacks,
  slopeAnchor,
  wallOverhangM,
} from './drawing'
import { distance, distanceToSegment } from './geometry'
import { buildHouse, setWallLengthMm } from './house'
import { offsetRing } from '../geometry/offsets'
import { snapMillimetres } from '../geometry/intersections'
import {
  contourFromHouse,
  createWall,
  deleteWall,
  exteriorWalls,
  getContourOrientation,
  getPolygonArea,
  getWallLength,
  houseFromPixels,
  interiorWalls,
  movePoint,
  roofRingPx,
  setPointLock,
  setWallLength,
  validateContour,
  createProject,
  defineAddition,
  defineBay,
  exteriorContour,
  setRoofZone,
  wallSegments,
} from '../model/HouseModel'
import { buildRoofFromHouse, roofInputFromHouse } from '../model/roofAdapter'
import { cornerAt, signedArea } from './roof/analyze'
import {
  applyNodeShifts,
  applyRidgeEdit,
  applyRidgeEnds,
  applyRidgeTunes,
  bindingDimensions,
  buildRoof,
  dimensionChains,
  dimensionOutside,
  elementCard,
  elementGraph,
  hitGraphElement,
  ridgeIdentity,
  pxToMm,
  roofHeightAt,
  roofElements,
  skeletonJoints,
  validateRoof,
  longestRidgeIndex,
  missingHipCorners,
  roofNodes,
  withAddedMembers,
  withCornerHips,
  type RoofModel,
  type SkeletonKind,
  type TimberType,
} from './roof'

let failed = 0

function assert(cond: boolean, msg: string) {
  if (!cond) {
    failed++
    console.error('FAIL', msg)
  } else {
    console.log('ok', msg)
  }
}

function sumKind(model: RoofModel, kind: SkeletonKind): number {
  return model.skeleton
    .filter((s) => s.kind === kind)
    .reduce((sum, s) => sum + s.lengthM, 0)
}

function countType(model: RoofModel, type: TimberType): number {
  return model.members.filter((m) => m.type === type).length
}

function rect(w: number, h: number) {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ]
}

const m = (px: number) => px / PX_PER_METER

console.log('rectangle hip 10 x 6 m')
const hip = buildRoof(rect(10 * PX_PER_METER, 6 * PX_PER_METER), {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.6,
  mode: 'hip',
})
assert(hip.ok, 'hip ok')
{
  const board = hip.members.find((member) => member.type === 'ridge-board' && member.lengthM > 1)
  const named = board ? ridgeIdentity(hip, board.start, board.end) : null
  assert(named?.n === 1, `rectangle ridge is number 1, got ${named?.n}`)
}
assert(hip.analysis.isRectangle, 'detected rectangle')
assert(hip.analysis.reflexCount === 0, 'no reflex corners')
const ridge = sumKind(hip, 'ridge')
const hips = sumKind(hip, 'hip')
const valleys = sumKind(hip, 'valley')
console.log('  ridge', ridge.toFixed(2), 'hip', hips.toFixed(2), 'valley', valleys.toFixed(2), 'height', hip.ridgeHeightM.toFixed(2))
assert(ridge > 3.5 && ridge < 4.5, `ridge ~4 m, got ${ridge.toFixed(2)}`)
const ridgeSegs = hip.skeleton.filter((s) => s.kind === 'ridge')
assert(ridgeSegs.length === 1, `one ridge, got ${ridgeSegs.length}`)
if (ridgeSegs[0]) {
  const y = (ridgeSegs[0].a.y + ridgeSegs[0].b.y) / 2
  const xs = [ridgeSegs[0].a.x, ridgeSegs[0].b.x].sort((p, q) => p - q)
  assert(Math.abs(y - 120) < 6, `ridge on centerline y=120, got ${y.toFixed(1)}`)
  assert(Math.abs(ridgeSegs[0].a.y - ridgeSegs[0].b.y) < 6, 'ridge is horizontal')
  assert(Math.abs(xs[0] - 120) < 8 && Math.abs(xs[1] - 280) < 8, `ridge from x=120 to 280, got ${xs.map((n) => n.toFixed(0)).join('..')}`)
}
assert(hips > 15 && hips < 19, `hips ~17 m, got ${hips.toFixed(2)}`)
assert(valleys < 0.2, 'no valleys on rectangle')
assert(Math.abs(hip.ridgeHeightM - 3 / Math.sqrt(3)) < 0.15, `height ~1.73, got ${hip.ridgeHeightM.toFixed(2)}`)
assert(countType(hip, 'common-rafter') > 4, 'has common rafters')
assert(countType(hip, 'jack-rafter') > 4, 'has jack rafters')
assert(countType(hip, 'hip-rafter') >= 4, 'has hip rafters')
assert(countType(hip, 'mauerlat') === 4, 'mauerlat on 4 walls')

console.log('drawing dimensions match the model')
{
  const drawn = buildRoof(rect(10 * PX_PER_METER, 6 * PX_PER_METER), {
    pitchDeg: 30,
    eaveOverhangM: 0.4,
    rafterSpacingM: 0.6,
    mode: 'hip',
  })
  assert(drawn.ok, 'drawing roof ok')
  for (let i = 0; i < drawn.walls.length; i++) {
    const overhang = wallOverhangM(drawn, i)
    assert(Math.abs(overhang - 0.4) < 0.02, `wall ${i} overhang 0.40 m, got ${overhang.toFixed(3)}`)
  }
  assert(formatDim(0.4) === '40 см', `40 cm label, got ${formatDim(0.4)}`)
  assert(formatDim(4) === '4,00 м', `4 m label, got ${formatDim(4)}`)
  const spec = buildSchedule(drawn, [])
  const ridgeRow = spec.rows.find((row) => row.mark === 'К1')
  assert(ridgeRow != null && ridgeRow.lengthCm === 400, `spec ridge 400 cm, got ${ridgeRow?.lengthCm}`)
  assert(formatRun(3.4) === '3,40 м', `run label, got ${formatRun(3.4)}`)
  const sheet = planGraphics(drawn, 1)
  assert(sheet.nodes.length === 2, `two ridge nodes, got ${sheet.nodes.length}`)
  const marks = new Set(sheet.nodes.map((node) => node.designation))
  assert(marks.has('К1.1') && marks.has('К1.2'), `ridge ends ${[...marks].join(',')}`)
  for (const node of sheet.nodes) {
    const run = node.heightM / Math.tan((drawn.pitchDeg * Math.PI) / 180)
    assert(Math.abs(node.fromEaveM - run) < 0.15, `node ${node.designation} from eave ${node.fromEaveM.toFixed(2)}, run ${run.toFixed(2)}`)
    assert(Math.abs(node.fromEaveM - node.fromWallM - 0.4) < 0.08, `wall tie ${node.fromWallM.toFixed(2)}`)
    const note = sheet.notes.find((item) => item.n === node.n)
    assert(note != null && note.lines.some((line) => line.startsWith('от свеса:')), `note for ${node.designation}`)
    assert(note != null && note.lines.some((line) => line.startsWith('h ')), `height note ${node.designation}`)
  }
  for (let i = 0; i < sheet.notes.length; i++) {
    for (let j = i + 1; j < sheet.notes.length; j++) {
      const a = sheet.notes[i]
      const b = sheet.notes[j]
      const apart =
        Math.abs(a.x - b.x) * 2 >= a.w + b.w - 1 || Math.abs(a.y - b.y) * 2 >= a.h + b.h - 1
      assert(apart, 'node notes stay apart')
    }
  }
  const hit = hitPlan(sheet, { x: sheet.nodes[0].x, y: sheet.nodes[0].y }, 1)
  assert(hit?.kind === 'node' && hit.n === sheet.nodes[0].n, 'click hits the node')
  const info = hit ? describePlanHit(sheet, hit) : null
  assert(info?.title === sheet.nodes[0].designation, `card title ${info?.title}`)
  assert(hitPlan(sheet, { x: -500, y: -500 }, 1) == null, 'empty click misses')
  const slopes = numberedSlopes(drawn)
  assert(slopes.length === 4, `four slopes, got ${slopes.length}`)
  assert(slopes.every((slope, index) => slope.n === index + 1), 'slopes numbered in wall order')
  assert(slopes.every((slope) => Math.abs(slope.pitchDeg - 30) < 1), 'rectangle slopes stay near 30')
  const anchor = slopeAnchor(drawn, slopes[0].edge)
  const slopeHit = hitSlope(drawn, anchor, 1)
  assert(slopeHit === 1, `click hits slope 1, got ${slopeHit}`)
  const slopeCard = describePlanHit(sheet, { kind: 'slope', n: 1 }, drawn)
  assert(slopeCard?.title === 'Скат 1', `slope card ${slopeCard?.title}`)
  const backs = ridgeSetbacks(drawn)
  assert(backs.length === 4, `setback on every eave, got ${backs.length}`)
  assert(
    backs.every((row) => Math.abs(row.meters - 3.4) < 0.08),
    `setback 3.40 m from the eave, got ${backs.map((row) => row.meters.toFixed(2)).join(' ')}`,
  )
  const sections = defaultSections()
  const materials = buildMaterialTakeoff(drawn, [], { stockLengthM: 6, battenSpacingM: 0.3, wastePercent: 0 }, sections)
  const resized = defaultSections()
  resized.common = { thicknessMm: 40, widthMm: 100 }
  const edited = buildMaterialTakeoff(drawn, [], { stockLengthM: 6, battenSpacingM: 0.3, wastePercent: 0 }, resized)
  const commons = edited.lines.find((line) => line.name === 'Рядовое стропило')
  assert(sections.jack.thicknessMm === 50 && sections.jack.widthMm === 150, 'jacks are 50×150')
  assert(sections.beam.thicknessMm === 50 && sections.beam.widthMm === 200, 'floor beams are 50×200')
  assert(sections.ridge.thicknessMm === 50 && sections.ridge.widthMm === 150, 'ridge is 50×150')
  assert(sections.hip.thicknessMm === 50 && sections.hip.widthMm === 150, 'hip is 50×150')
  assert(sections.fascia.thicknessMm === 25 && sections.fascia.widthMm === 150, 'fascia is 25×150')
  const fascia = materials.lines.find((line) => line.key === 'fascia')
  const jacks = materials.lines.find((line) => line.key === 'jack')
  assert(fascia?.section === '25×150' && fascia.pieces === 4, `fascia line ${fascia?.section} × ${fascia?.pieces}`)
  assert(jacks?.section === '50×150', `jack section ${jacks?.section}`)
  assert(commons?.section === '40×100', `edited section ${commons?.section}`)
  assert(
    commons != null && Math.abs(commons.volumeM3 - commons.lengthM * 0.04 * 0.1) < 0.001,
    `volume follows the section, got ${commons?.volumeM3}`,
  )
  const expectPlan = 10.8 * 6.8
  const expectSlope = expectPlan / Math.cos((30 * Math.PI) / 180)
  assert(Math.abs(materials.planM2 - expectPlan) < 0.4, `plan area ${materials.planM2.toFixed(2)}`)
  assert(Math.abs(materials.slopeM2 - expectSlope) < 1.2, `slope area ${materials.slopeM2.toFixed(2)} vs ${expectSlope.toFixed(2)}`)
  assert(materials.lines.some((line) => line.name === 'Рядовое стропило' && line.pieces > 0), 'commons are in the takeoff')
  assert(materials.battenM > materials.slopeM2, 'battens are longer than one pass over the slope')
  const volumeSum = materials.lines.reduce((sum, line) => sum + line.volumeM3, 0)
  assert(Math.abs(materials.volumeM3 - volumeSum) < 0.0001, `total volume ${materials.volumeM3.toFixed(3)}`)
  assert(materials.volumeM3 > 0, 'total volume is more than zero')
  const priced = defaultPrices()
  const commonLine = materials.lines.find((line) => line.name === 'Рядовое стропило')
  priced.common = 20000
  assert(
    commonLine != null && Math.abs(materialCost(materials.lines, priced) - commonLine.volumeM3 * 20000) < 0.05,
    'line sum is volume times price',
  )
  const scaled = pricesForTotal(materials.lines, priced, (commonLine?.volumeM3 ?? 0) * 40000)
  assert(
    Math.abs(materialCost(materials.lines, scaled) - (commonLine?.volumeM3 ?? 0) * 40000) < 1,
    'editing the total keeps the same money',
  )
  const flat = pricesForTotal(materials.lines, defaultPrices(), 1000)
  assert(Math.abs(materialCost(materials.lines, flat) - 1000) < 0.05, 'a typed total fills empty prices')
}

console.log('square hip')
const square = buildRoof(rect(8 * PX_PER_METER, 8 * PX_PER_METER), {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.8,
  mode: 'hip',
})
assert(square.ok, 'square ok')
assert(sumKind(square, 'ridge') < 0.4, `square ridge ~0, got ${sumKind(square, 'ridge').toFixed(2)}`)
assert(countType(square, 'hip-rafter') >= 4, 'square hips')

console.log('gable rectangle')
const gable = buildRoof(rect(10 * PX_PER_METER, 6 * PX_PER_METER), {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.6,
  mode: 'gable',
})
assert(gable.ok && gable.modeUsed === 'gable', 'gable mode')
assert(sumKind(gable, 'hip') < 0.2, 'gable has no hips')
assert(sumKind(gable, 'ridge') > 9 && sumKind(gable, 'ridge') < 11, `gable ridge ~10, got ${sumKind(gable, 'ridge').toFixed(2)}`)
assert(countType(gable, 'verge-rafter') === 4, 'four verge rafters')
assert(countType(gable, 'jack-rafter') === 0, 'no jacks on gable')

const gableOnEnd = buildRoof(rect(10 * PX_PER_METER, 6 * PX_PER_METER), {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.6,
  mode: 'gable',
  gableWall: 1,
})
assert(gableOnEnd.ok && gableOnEnd.modeUsed === 'gable', 'chosen wall makes a gable')
{
  const seg = gableOnEnd.skeleton.find((s) => s.kind === 'ridge')
  assert(seg != null, 'chosen gable has a ridge')
  if (seg) {
    assert(Math.abs(seg.a.y - seg.b.y) < 8, 'ridge runs into the chosen end wall')
    const xs = [seg.a.x, seg.b.x]
    assert(xs.some((x) => Math.abs(x - 400) < 8), 'ridge meets the chosen wall')
    assert(xs.every((x) => Math.abs(x) > 40), 'ridge stops short of the opposite wall')
    assert(Math.abs(seg.lengthM - 7) < 0.4, `ridge is the depth minus the hip, got ${seg.lengthM.toFixed(2)}`)
  }
}
assert(gableOnEnd.skeleton.filter((s) => s.kind === 'hip').length === 2, 'one hip on the opposite end')
assert(countType(gableOnEnd, 'verge-rafter') === 2, 'verge rafters only on the chosen wall')
assert(countType(gableOnEnd, 'jack-rafter') > 0, 'jacks fill the hip end')
assert(headsLieOnSkeleton(gableOnEnd), 'single gable rafters meet the ridge and hips')
const gableOnLong = buildRoof(rect(10 * PX_PER_METER, 6 * PX_PER_METER), {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.6,
  mode: 'gable',
  gableWall: 0,
})
{
  const seg = gableOnLong.skeleton.find((s) => s.kind === 'ridge')
  assert(seg != null && Math.abs(seg.a.x - seg.b.x) < 8, 'gable on the long wall turns the ridge')
  const ys = seg ? [seg.a.y, seg.b.y] : []
  assert(ys.some((y) => Math.abs(y) < 8), 'ridge meets the chosen long wall')
  assert(ys.every((y) => Math.abs(y - 240) > 40), 'opposite long wall is not a gable')
  assert(seg != null && Math.abs(seg.lengthM - 1) < 0.4, `short ridge ${seg?.lengthM.toFixed(2)}`)
}
assert(gableOnLong.skeleton.filter((s) => s.kind === 'hip').length === 2, 'hips only opposite the long gable')

console.log('gable on a notched plan')
const notch = [
  { x: 0, y: 0 },
  { x: 520, y: 0 },
  { x: 520, y: 200 },
  { x: 320, y: 200 },
  { x: 320, y: 360 },
  { x: 0, y: 360 },
]
const notchGable = buildRoof(notch, {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.6,
  mode: 'gable',
  gableWall: 3,
})
assert(notchGable.ok && notchGable.modeUsed === 'gable', 'notch wall can be a gable')
assert(
  notchGable.notes.some((note) => note.includes('стене 4')),
  'note names the chosen wall',
)
{
  const wallA = notch[3]
  const wallB = notch[4]
  const meets = notchGable.skeleton.some(
    (seg) => distanceToSegment(seg.a, wallA, wallB) < 8 || distanceToSegment(seg.b, wallA, wallB) < 8,
  )
  assert(meets, 'ridge or hip meets the chosen wall')
}
assert(
  notchGable.members.some((member) => member.type === 'verge-rafter'),
  'verge rafter on the chosen wall',
)
assert(
  !notchGable.members.some(
    (member) =>
      (member.type === 'common-rafter' || member.type === 'jack-rafter') &&
      distanceToSegment(member.start, notch[3], notch[4]) < 8,
  ),
  'no rafters spring from the gable wall',
)
assert(headsLieOnSkeleton(notchGable), 'notch gable rafters meet the skeleton')

console.log('L-shape valley')
const L = [
  { x: 0, y: 0 },
  { x: 400, y: 0 },
  { x: 400, y: 160 },
  { x: 240, y: 160 },
  { x: 240, y: 320 },
  { x: 0, y: 320 },
]
const lroof = buildRoof(L, {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.7,
  mode: 'hip',
})
assert(lroof.ok, 'L ok')
assert(lroof.analysis.reflexCount === 1, `one reflex, got ${lroof.analysis.reflexCount}`)
assert(!lroof.analysis.isRectangle, 'L is not a rectangle')
assert(lroof.modeUsed === 'hip', 'L stays hip even if gable requested later')
const lValley = sumKind(lroof, 'valley')
console.log('  L valley', lValley.toFixed(2), 'hip', sumKind(lroof, 'hip').toFixed(2), 'ridge', sumKind(lroof, 'ridge').toFixed(2))
assert(lValley > 0.4, `L has a valley, got ${lValley.toFixed(2)}`)
assert(headsLieOnSkeleton(lroof), 'L rafter heads meet ridges, hips and valleys')
assert(valleyRidgeJacks(lroof) >= 2, `L valley carries jacks up to the ridge, got ${valleyRidgeJacks(lroof)}`)
assert(headsLieOnSkeleton(hip), 'rectangle rafter heads meet the skeleton')
assert(
  lroof.skeleton.some(
    (seg) =>
      seg.kind === 'ridge' &&
      Math.abs(seg.a.y - 80) < 8 &&
      Math.abs(seg.b.y - 80) < 8,
  ),
  'L lower wing ridge sits at mid-height',
)
const lSlope = lroof.skeleton.find((seg) => seg.kind === 'ridge' && Math.abs(seg.z0 - seg.z1) >= 1)
assert(lSlope != null, 'L corner ridge stays sloped until that wall is a bay')
const lBay = buildRoof(L, {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.7,
  mode: 'hip',
  bayWalls: [1],
})
assert(
  lBay.skeleton.filter((seg) => seg.kind === 'ridge').every((seg) => Math.abs(seg.z0 - seg.z1) < 1),
  'chosen bay wall levels its ridge',
)
const lMain = buildRoof(L, {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.7,
  mode: 'hip',
  bayWalls: [5],
})
assert(
  lMain.skeleton.some((seg) => seg.kind === 'ridge' && Math.abs(seg.z0 - seg.z1) >= 1),
  'a main wall is not a bay',
)
for (const seg of lroof.skeleton.filter((s) => s.kind === 'ridge')) {
  const mid = { x: (seg.a.x + seg.b.x) / 2, y: (seg.a.y + seg.b.y) / 2 }
  const outline = minOutline(mid, L)
  assert(outline > 8, `ridge stays off the walls, clearance ${outline.toFixed(1)}`)
}
{
  const sheet = planGraphics(lroof, 1)
  assert(sheet.nodes.length >= 2, `L has ridge nodes, got ${sheet.nodes.length}`)
  assert(sheet.links.some((link) => link.kind === 'valley'), 'L sheet keeps the valley')
  assert(
    sheet.nodes.some((node) => node.designation.startsWith('К')),
    'L nodes carry ridge marks',
  )
  for (const node of sheet.nodes) {
    assert(Number.isFinite(node.fromEaveM) && node.fromEaveM >= 0, `L eave tie ${node.designation}`)
    assert(sheet.notes.some((note) => note.n === node.n), `L note ${node.designation}`)
  }
  for (let i = 0; i < sheet.notes.length; i++) {
    for (let j = i + 1; j < sheet.notes.length; j++) {
      const a = sheet.notes[i]
      const b = sheet.notes[j]
      const apart =
        Math.abs(a.x - b.x) * 2 >= a.w + b.w - 1 || Math.abs(a.y - b.y) * 2 >= a.h + b.h - 1
      assert(apart, `L notes stay apart ${a.n} ${b.n}`)
    }
  }
}

console.log('notch keeps both valleys joined to the ridge')
{
  const notch = buildRoof(
    [
      { x: 0, y: 0 },
      { x: 520, y: 0 },
      { x: 520, y: 160 },
      { x: 340, y: 160 },
      { x: 340, y: 80 },
      { x: 180, y: 80 },
      { x: 180, y: 160 },
      { x: 0, y: 160 },
    ],
    { pitchDeg: 30, eaveOverhangM: 0.4, rafterSpacingM: 0.6, mode: 'hip' },
  )
  assert(notch.ok, 'notch ok')
  assert(notch.faces.length === notch.eave.length, `notch face per wall, ${notch.faces.length}/${notch.eave.length}`)
  const valleys = notch.skeleton.filter((seg) => seg.kind === 'valley')
  assert(valleys.length === 2, `notch has two valleys, got ${valleys.length}`)
  for (const seg of valleys) {
    const head = seg.z0 >= seg.z1 ? seg.a : seg.b
    const joined = notch.skeleton.some(
      (other) =>
        other !== seg &&
        (distance(other.a, head) < 8 || distance(other.b, head) < 8),
    )
    assert(joined, 'notch valley reaches a node')
  }
  assert(headsLieOnSkeleton(notch), 'notch rafter heads meet the skeleton')
  assert(validateRoof(notch).length === 0, `notch issues ${validateRoof(notch).join('; ')}`)
  assert(valleyRidgeJacks(notch) >= 2, `notch valleys carry jacks, got ${valleyRidgeJacks(notch)}`)
}

const valley = lroof.skeleton.find((seg) => seg.kind === 'valley')
assert(valley != null, 'L valley segment')
if (valley) {
  const nodes = roofNodes(lroof)
  assert(nodes.some((node) => node.open), 'L has an open joint or a closed one')
  const moved = applyNodeShifts(lroof, [{ x: valley.a.x, y: valley.a.y, dx: 24, dy: 0 }])
  const shifted = moved.skeleton.find((seg) => seg.kind === 'valley')
  assert(
    !!shifted &&
      (Math.abs(shifted.a.x - (valley.a.x + 24)) < 1 ||
        Math.abs(shifted.b.x - (valley.b.x + 24)) < 1),
    'dragging a joint moves the valley end',
  )
}
const linked = withAddedMembers(lroof, [
  {
    id: 'extra-ridge',
    type: 'ridge-board',
    start: { x: 160, y: 80 },
    end: { x: 160, y: 140 },
    z0: 50,
    z1: 50,
  },
])
assert(
  linked.members.some((member) => member.id === 'extra-ridge' && member.type === 'ridge-board'),
  'added ridge is a board',
)
assert(
  linked.skeleton.some((seg) => seg.kind === 'ridge' && Math.abs(seg.b.y - 140) < 1),
  'added ridge joins the skeleton',
)

console.log('bay ridge meets main ridge')
const bay = buildRoof(
  [
    { x: 82, y: 80 },
    { x: 286, y: 80 },
    { x: 286, y: 169 },
    { x: 182, y: 169 },
    { x: 182, y: 269 },
    { x: 82, y: 269 },
  ],
  { pitchDeg: 30, eaveOverhangM: 0.4, rafterSpacingM: 0.6, mode: 'hip' },
)
const bayRidges = bay.skeleton.filter((s) => s.kind === 'ridge' && s.lengthM > 0.4)
const bayValley = bay.skeleton.find((s) => s.kind === 'valley')
assert(bay.ok && bayRidges.length === 2, `bay has two ridges, got ${bayRidges.length}`)
const joint = bayRidges[0]
const shares = [joint.a, joint.b].some(
  (p) => distance(p, bayRidges[1].a) < 2 || distance(p, bayRidges[1].b) < 2,
)
assert(shares, 'bay ridge and main ridge share a node')
assert(
  !!bayValley &&
    [bayValley.a, bayValley.b].some((p) =>
      [joint.a, joint.b, bayRidges[1].a, bayRidges[1].b].some((q) => distance(p, q) < 2),
    ),
  'valley is cut into that same node',
)
assert(headsLieOnSkeleton(bay), 'bay rafter heads meet the joint')

const lGable = buildRoof(L, {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.7,
  mode: 'gable',
})
assert(lGable.modeUsed === 'hip', 'gable request on L falls back to hip')
assert(lGable.notes.some((n) => n.includes('прямоугольника')), 'note about gable fallback')

console.log('U inner wall gets its ridge')
const U = [
  { x: 0, y: 0 },
  { x: 480, y: 0 },
  { x: 480, y: 200 },
  { x: 360, y: 200 },
  { x: 360, y: 80 },
  { x: 120, y: 80 },
  { x: 120, y: 200 },
  { x: 0, y: 200 },
]
const uroof = buildRoof(U, { pitchDeg: 30, eaveOverhangM: 0.4, rafterSpacingM: 0.6, mode: 'hip' })
assert(uroof.ok, 'U ok')
const uRidges = uroof.skeleton.filter((seg) => seg.kind === 'ridge' && seg.lengthM > 1)
assert(uRidges.length >= 3, `U has the cross ridge, got ${uRidges.length}`)
const innerRafters = uroof.members.filter((member) => {
  if (member.type !== 'common-rafter' && member.type !== 'jack-rafter') return false
  const foot = member.z0 <= member.z1 ? member.start : member.end
  return foot.y > 60 && foot.y < 120 && foot.x > 140 && foot.x < 340
})
assert(innerRafters.length > 2, `U inner wall has rafters, got ${innerRafters.length}`)

console.log('self-intersection rejected')
const bowtie = [
  { x: 0, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
  { x: 100, y: 0 },
]
const bad = buildRoof(bowtie, {
  pitchDeg: 30,
  eaveOverhangM: 0,
  rafterSpacingM: 0.6,
  mode: 'hip',
})
assert(!bad.ok, 'bowtie rejected')
assert(bad.members.length === 0, 'no members on invalid plan')

console.log('ccw rectangle still hips')
const ccw = buildRoof(
  [
    { x: 0, y: 0 },
    { x: 0, y: 240 },
    { x: 400, y: 240 },
    { x: 400, y: 0 },
  ],
  { pitchDeg: 30, eaveOverhangM: 0, rafterSpacingM: 0.6, mode: 'hip' },
)
console.log('ridge drag pulls rafters')
const ridgeIndex = longestRidgeIndex(hip)
const sample = hip.members.find((member) => member.type === 'common-rafter')
assert(sample != null && ridgeIndex >= 0, 'sample rafter and ridge')
if (sample && ridgeIndex >= 0) {
  const moved = applyRidgeEdit(hip, { ridgeIndex, dx: 40, dy: 0, rotation: 0 })
  const next = moved.members.find((member) => member.id === sample.id)
  assert(next != null, 'same rafter id')
  if (next) {
    assert(
      Math.hypot(next.start.x - sample.start.x, next.start.y - sample.start.y) < 0.5,
      'eave end stays',
    )
    assert(
      Math.hypot(next.end.x - sample.end.x, next.end.y - sample.end.y) > 20,
      `head follows ridge, moved ${Math.hypot(next.end.x - sample.end.x, next.end.y - sample.end.y).toFixed(1)}`,
    )
  }
  const turned = applyRidgeEdit(hip, { ridgeIndex, dx: 0, dy: 0, rotation: Math.PI / 6 })
  const ridge = turned.skeleton[ridgeIndex]
  const base = hip.skeleton[ridgeIndex]
  const baseAng = Math.atan2(base.b.y - base.a.y, base.b.x - base.a.x)
  const nextAng = Math.atan2(ridge.b.y - ridge.a.y, ridge.b.x - ridge.a.x)
  const delta = Math.abs(Math.atan2(Math.sin(nextAng - baseAng), Math.cos(nextAng - baseAng)))
  assert(Math.abs(delta - Math.PI / 6) < 0.05, `ridge rotated, delta ${delta.toFixed(3)}`)
  const longer = applyRidgeEdit(hip, { ridgeIndex, dx: 0, dy: 0, rotation: 0, lengthScale: 1.5 })
  const grown = sumKind(longer, 'ridge') / sumKind(hip, 'ridge')
  assert(grown > 1.45 && grown < 1.55, `ridge length scales, got ${grown.toFixed(2)}`)
}

console.log('each ridge end lengthens on its own')
{
  const index = longestRidgeIndex(hip)
  const before = hip.skeleton[index]
  const grownB = applyRidgeEnds(hip, [{ index, endA: 0, endB: 1 }])
  const endB = grownB.skeleton[index]
  assert(distance(before.a, endB.a) < 1, 'lengthening end 2 keeps end 1')
  assert(Math.abs(endB.lengthM - before.lengthM - 1) < 0.05, `end 2 adds 1 m, got ${endB.lengthM.toFixed(2)}`)
  const grownA = applyRidgeEnds(hip, [{ index, endA: 1, endB: 0 }])
  const endA = grownA.skeleton[index]
  assert(distance(before.b, endA.b) < 1, 'lengthening end 1 keeps end 2')
  assert(Math.abs(endA.lengthM - before.lengthM - 1) < 0.05, `end 1 adds 1 m, got ${endA.lengthM.toFixed(2)}`)
  const bayIndex = bay.skeleton.findIndex((seg) => seg.kind === 'ridge' && seg.lengthM > 0.4)
  const other = bay.skeleton.findIndex(
    (seg, i) => i !== bayIndex && seg.kind === 'ridge' && seg.lengthM > 0.4,
  )
  if (bayIndex >= 0 && other >= 0) {
    const stay = bay.skeleton[other]
    const moved = applyRidgeEnds(bay, [{ index: bayIndex, endA: 1.2, endB: 0 }])
    const still = moved.skeleton[other]
    assert(
      distance(stay.a, still.a) < 1 && distance(stay.b, still.b) < 1,
      'the other ridge stays while one end grows',
    )
  }
}

console.log('ridge pitch and height stay independent')
{
  const index = longestRidgeIndex(hip)
  const before = hip.skeleton[index]
  const mid = {
    x: (before.a.x + before.b.x) / 2,
    y: (before.a.y + before.b.y) / 2,
  }
  const steeper = applyRidgeTunes(hip, [
    { index, pitchDeg: 45, heightM: hip.ridgeHeightM },
  ])
  const after = steeper.skeleton[index]
  const mid2 = { x: (after.a.x + after.b.x) / 2, y: (after.a.y + after.b.y) / 2 }
  assert(distance(mid, mid2) < 1, 'steeper pitch keeps the ridge centre')
  assert(
    after.lengthM > before.lengthM * 1.5,
    `steeper pitch lengthens the ridge, ${before.lengthM.toFixed(2)} -> ${after.lengthM.toFixed(2)}`,
  )
  const pitched = steeper.members.find(
    (member) =>
      member.type === 'common-rafter' &&
      (distanceToSegment(member.start, after.a, after.b) <= 12 ||
        distanceToSegment(member.end, after.a, after.b) <= 12),
  )
  assert(
    pitched != null && Math.abs(pitched.slopeDeg - 45) < 1.5,
    `slope follows the new pitch, got ${pitched?.slopeDeg.toFixed(1)}`,
  )
  const higher = applyRidgeTunes(hip, [
    { index, pitchDeg: hip.pitchDeg, heightM: hip.ridgeHeightM + 0.5 },
  ])
  const lifted = higher.skeleton[index]
  const zMid = (lifted.z0 + lifted.z1) / 2
  assert(
    Math.abs(zMid - (hip.ridgeHeightM + 0.5) * PX_PER_METER) < 1.5,
    `height moves the ridge, z ${zMid.toFixed(1)}`,
  )
  assert(
    Math.abs(lifted.lengthM - before.lengthM) / before.lengthM < 0.05,
    'height keeps the ridge length',
  )
  const held = higher.members.find(
    (member) =>
      member.type === 'common-rafter' &&
      (distanceToSegment(member.start, lifted.a, lifted.b) <= 12 ||
        distanceToSegment(member.end, lifted.a, lifted.b) <= 12),
  )
  assert(
    held != null && Math.abs(held.slopeDeg - hip.pitchDeg) < 1.5,
    `height keeps the pitch, got ${held?.slopeDeg.toFixed(1)}`,
  )
  const bayIndex = bay.skeleton.findIndex((seg) => seg.kind === 'ridge' && seg.lengthM > 0.4)
  const other = bay.skeleton.findIndex(
    (seg, i) => i !== bayIndex && seg.kind === 'ridge' && seg.lengthM > 0.4,
  )
  if (bayIndex >= 0 && other >= 0) {
    const stay = bay.skeleton[other]
    const tunedBay = applyRidgeTunes(bay, [
      { index: bayIndex, pitchDeg: 45, heightM: (stay.z0 + stay.z1) / 2 / PX_PER_METER },
    ])
    const still = tunedBay.skeleton[other]
    assert(
      distance(stay.a, still.a) < 1 && distance(stay.b, still.b) < 1,
      'the other ridge stays where it was',
    )
  }
}

const bare = missingHipCorners(gable)
assert(bare.length === 4, `gable corners can take a hip, got ${bare.length}`)
const added = withCornerHips(gable, [bare[0]])
assert(countType(added, 'hip-rafter') === 1, 'manual corner hip')
assert(missingHipCorners(added).length === 3, 'that corner is no longer free')

assert(ccw.ok, 'ccw ok')
assert(sumKind(ccw, 'ridge') > 3.5 && sumKind(ccw, 'ridge') < 4.5, `ccw ridge ~4, got ${sumKind(ccw, 'ridge').toFixed(2)}`)

void m

function valleyRidgeJacks(model: RoofModel): number {
  const valleys = model.skeleton.filter((seg) => seg.kind === 'valley')
  const tops = model.skeleton.filter((seg) => seg.kind === 'ridge' || seg.kind === 'hip')
  return model.members.filter((member) => {
    if (member.type !== 'jack-rafter') return false
    const onValley = valleys.some((seg) => distanceToSegment(member.start, seg.a, seg.b) < 8)
    const onTop = tops.some((seg) => distanceToSegment(member.end, seg.a, seg.b) < 8)
    return onValley && onTop
  }).length
}

function headsLieOnSkeleton(model: RoofModel): boolean {
  const lines = model.skeleton.filter((seg) => seg.kind !== 'verge')
  let missed = 0
  for (const member of model.members) {
    if (
      member.type !== 'common-rafter' &&
      member.type !== 'jack-rafter' &&
      member.type !== 'verge-rafter'
    ) {
      continue
    }
    const near = lines.some(
      (seg) => distanceToSegment(member.end, seg.a, seg.b) < 8,
    )
    if (!near) missed++
  }
  if (missed > 0) console.error('  rafter heads off skeleton', missed)
  return missed === 0
}

function minOutline(
  point: { x: number; y: number },
  poly: Array<{ x: number; y: number }>,
): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    best = Math.min(best, distanceToSegment(point, a, b))
  }
  return best
}

if (failed > 0) {
  console.error(`${failed} failed`)
  process.exit(1)
}
console.log('element records')
{
  const pieces = roofElements(hip, defaultSections())
  const spec = buildSchedule(hip, [], defaultSections())
  assert(pieces.length > 0, 'rectangle has element records')
  assert(pieces.every((piece) => piece.zone === 'Z-01' && piece.source === 'drawn'), 'one drawn zone')
  assert(pxToMm(200) === 5000, `200 px is 5000 mm, got ${pxToMm(200)}`)
  const ridge = pieces.find((piece) => piece.type === 'ridge-board')
  assert(ridge != null && ridge.mark === 'К1' && ridge.lengthMm === 4000, `ridge record ${ridge?.mark} ${ridge?.lengthMm}`)
  assert(ridge != null && ridge.section === '50×150', `ridge section ${ridge?.section}`)
  const common = pieces.find((piece) => piece.type === 'common-rafter')
  assert(common != null && common.section === '50×160' && common.plane != null, 'common names its slope')
  assert(common != null && common.meets === 'ridge', `common meets ${common?.meets}`)
  const mismatch = pieces.filter((piece) => {
    const member = hip.members.find((item) => item.id === piece.id)
    return spec.markById.get(piece.id) !== piece.mark || member == null || piece.lengthMm !== Math.round(member.lengthM * 1000)
  })
  assert(mismatch.length === 0, `element marks or lengths differ, ${mismatch.length}`)
}

console.log('named joints and plane height')
assert(validateRoof(hip).length === 0, `hip issues ${validateRoof(hip).join('; ')}`)
assert(validateRoof(gable).length === 0, `gable issues ${validateRoof(gable).join('; ')}`)
assert(validateRoof(gableOnEnd).length === 0, `end gable issues ${validateRoof(gableOnEnd).join('; ')}`)
assert(validateRoof(lroof).length === 0, `L issues ${validateRoof(lroof).join('; ')}`)
assert(validateRoof(notchGable).length === 0, `notch gable issues ${validateRoof(notchGable).join('; ')}`)
assert(validateRoof(uroof).length === 0, `U issues ${validateRoof(uroof).join('; ')}`)
assert(validateRoof(bay).length === 0, `bay issues ${validateRoof(bay).join('; ')}`)
assert(validateRoof(bad).length > 0, 'invalid plan reports errors')
{
  const height = roofHeightAt(hip, 0, { x: 200, y: 120 })
  assert(height != null && Math.abs(height - hip.ridgeHeightM) < 0.05, `plane height ${height}`)
  const joint = skeletonJoints(hip.skeleton).find(
    (item) => Math.abs(item.x - 120) < 1 && Math.abs(item.y - 120) < 1,
  )
  assert(joint != null && joint.edges.length >= 2, 'ridge end names the edges that meet')
  const kept = hip.skeleton.some(
    (seg) =>
      (seg.a.x === joint?.x && seg.a.y === joint?.y) ||
      (seg.b.x === joint?.x && seg.b.y === joint?.y),
  )
  assert(kept, 'joint stays on an existing end')
}

console.log('element references and dimension chains')
{
  const roof = buildRoof(rect(10 * PX_PER_METER, 6 * PX_PER_METER), {
    pitchDeg: 30,
    eaveOverhangM: 0.4,
    rafterSpacingM: 0.6,
    mode: 'hip',
  })
  const graph = elementGraph(roof)
  const ids = new Set(graph.elements.map((item) => item.id))
  const finite =
    graph.elements.every((item) => Number.isFinite(item.lengthMm) && Number.isFinite(item.a.x) && Number.isFinite(item.b.y)) &&
    graph.references.every((item) => Number.isFinite(item.distanceMm) && item.distanceMm >= 0 && Number.isFinite(item.at.x) && ids.has(item.targetId))
  assert(finite, 'references stay finite and point at real elements')
  assert(graph.elements.filter((item) => item.kind === 'corner').length === 4, 'four corners')
  assert(graph.elements.filter((item) => item.kind === 'gable').length === 0, 'hip has no gable record')
  const corner = graph.elements.find((item) => item.id === 'C-01')
  assert(corner != null && corner.angleDeg != null && Math.abs(corner.angleDeg - 90) < 1, `corner angle ${corner?.angleDeg}`)
  const wall = graph.elements.find((item) => item.id === 'W-01')
  assert(wall != null && wall.lengthMm === 10000, `wall W-01 ${wall?.lengthMm}`)
  const eaveTie = graph.references.find((item) => item.elementId === 'W-01' && item.referenceType === 'nearestEave')
  assert(eaveTie != null && eaveTie.targetId === 'E-01' && Math.abs(eaveTie.distanceMm - 400) < 40, `wall to eave ${eaveTie?.distanceMm}`)
  const ridge = graph.elements.find((item) => item.memberType === 'ridge-board')
  assert(ridge != null && ridge.mark === 'К1', `ridge mark ${ridge?.mark}`)
  if (ridge) {
    const toWall = graph.references.find((item) => item.elementId === ridge.id && item.referenceType === 'nearestWall')
    const toEave = graph.references.find((item) => item.elementId === ridge.id && item.referenceType === 'nearestEave')
    assert(toWall != null && Math.abs(toWall.distanceMm - 3000) < 120, `ridge to wall ${toWall?.distanceMm}`)
    assert(toEave != null && Math.abs(toEave.distanceMm - 3400) < 120, `ridge to eave ${toEave?.distanceMm}`)
    const ends = graph.references.filter((item) => item.elementId === ridge.id && (item.referenceType === 'start' || item.referenceType === 'end'))
    const hipEnd = ends.some((item) => graph.elements.find((element) => element.id === item.targetId)?.memberType === 'hip-rafter')
    assert(hipEnd, 'ridge end meets a hip')
    const binds = bindingDimensions(graph, ridge.id)
    assert(binds.some((item) => item.endId === toWall?.targetId && item.valueMm === toWall?.distanceMm), 'binding uses the wall distance')
    assert(binds.every((item) => item.label === String(item.valueMm)), 'binding label is millimetres')
    const sideEaves = binds.filter((item) => item.endId.startsWith('E-') && Math.abs(item.valueMm - 3400) < 150)
    const sideWalls = binds.filter((item) => item.endId.startsWith('W-') && Math.abs(item.valueMm - 3000) < 150)
    assert(sideEaves.length >= 2, `ridge setback to both eaves, got ${sideEaves.length}`)
    assert(sideWalls.length >= 2, `ridge setback to both walls, got ${sideWalls.length}`)
  }
  const common = graph.elements.find((item) => item.memberType === 'common-rafter')
  if (common) {
    const start = graph.references.find((item) => item.elementId === common.id && item.referenceType === 'start')
    const slope = graph.references.find((item) => item.elementId === common.id && item.referenceType === 'onSlope')
    const end = graph.references.find((item) => item.elementId === common.id && item.referenceType === 'end')
    const endType = graph.elements.find((item) => item.id === end?.targetId)?.memberType
    assert(start != null && start.targetId.startsWith('E-') && start.distanceMm > 0, `common station ${start?.targetId} ${start?.distanceMm}`)
    assert(slope != null && slope.targetId.startsWith('S-'), `common slope ${slope?.targetId}`)
    assert(endType === 'ridge-board' || endType === 'hip-rafter', `common ends on ${endType}`)
  }
  const chains = dimensionChains(roof)
  const overallX = chains.find((item) => item.id === 'overall-x')
  const overallY = chains.find((item) => item.id === 'overall-y')
  assert(overallX != null && overallX.valueMm === 10000, `overall width ${overallX?.valueMm}`)
  assert(overallY != null && overallY.valueMm === 6000, `overall depth ${overallY?.valueMm}`)
  assert(chains.filter((item) => item.chain === 'walls').length === 4, 'four wall chains')
  assert(chains.every((item) => dimensionOutside(roof, item) && Number.isFinite(item.valueMm)), 'chains sit outside the walls')
  const gableGraph = elementGraph(gableOnEnd)
  const gables = gableGraph.elements.filter((item) => item.kind === 'gable')
  assert(gables.length === 1 && gables[0].sourceIndex === 1, `one gable on wall ${gables[0]?.sourceIndex}`)
  if (gables[0]?.apex) {
    const baseA = gableOnEnd.walls[1]
    const baseB = gableOnEnd.walls[2]
    assert(distanceToSegment(gables[0].apex, baseA, baseB) < 12, 'gable apex lies on the chosen wall')
  } else {
    assert(false, 'gable apex missing')
  }
  assert(elementGraph(gable).elements.filter((item) => item.kind === 'gable').length === 2, 'two-gable rectangle has two gables')
  const reflex = elementGraph(lroof).elements.find((item) => item.kind === 'corner' && (item.angleDeg ?? 0) > 180)
  assert(reflex != null, 'L keeps the reflex corner angle')
  const lChains = dimensionChains(lroof)
  assert(lChains.filter((item) => item.chain === 'walls').length === L.length, 'L has a chain per wall')
  assert(elementGraph(bad).elements.length === 0, 'invalid plan has no references')
  const ridgeHit = graph.elements.find((item) => item.memberType === 'ridge-board')
  if (ridgeHit) {
    const mid = { x: (ridgeHit.a.x + ridgeHit.b.x) / 2, y: (ridgeHit.a.y + ridgeHit.b.y) / 2 }
    assert(hitGraphElement(roof, mid, 1) === ridgeHit.id, 'click on the ridge selects it')
    const card = elementCard(roof, ridgeHit.id)
    assert(card != null && card.title.includes('К1'), `ridge card ${card?.title}`)
    assert(card?.rows.some((row) => row.label === 'Длина' && row.value === `${ridgeHit.lengthMm} мм`), 'ridge card length is millimetres')
    assert(card?.rows.filter((row) => row.label === 'До стены' && row.value.includes('3000')).length >= 2, 'ridge card names both wall setbacks')
    assert(card?.rows.filter((row) => row.label === 'До карниза' && row.value.includes('3400')).length >= 2, 'ridge card names both eave setbacks')
  }
  assert(hitGraphElement(roof, { x: 0, y: 0 }, 1) === 'C-01', 'click on a corner selects it')
  assert(hitGraphElement(roof, { x: -800, y: -800 }, 1) == null, 'empty drawing click misses')
  assert(hitGraphElement(gableOnEnd, { x: 400, y: 40 }, 1) === 'G-01', 'click on the gable wall selects the gable')
}

console.log('house model')
{
  const rect: Contour = {
    id: 'house',
    closed: true,
    points: [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 240 },
      { x: 0, y: 240 },
    ],
  }
  const house = buildHouse(rect, { gableWall: 1, overhangM: 0.4 })
  assert(house.coordinates.pxPerMeter === PX_PER_METER, 'one plan scale')
  assert(house.walls[0]?.id === 'W-01' && house.walls[0].lengthMm === 10000, `W-01 ${house.walls[0]?.lengthMm}`)
  assert(house.walls[1]?.id === 'W-02' && house.walls[1].lengthMm === 6000 && house.walls[1].gable, 'W-02 is the gable')
  assert(house.walls.every((wall) => wall.overhangMm === 400), 'overhang is recorded on every wall')
  const c1 = house.corners[0]
  assert(c1?.id === 'C-01' && c1.xMm === 0 && c1.yMm === 0, 'C-01 keeps plan coordinates')
  assert(c1?.nextWallId === 'W-01' && c1.prevWallId === 'W-04', `C-01 walls ${c1?.prevWallId} ${c1?.nextWallId}`)
  assert(Math.abs((c1?.interiorDeg ?? 0) - 90) < 0.1 && Math.abs((c1?.exteriorDeg ?? 0) - 270) < 0.1, 'C-01 is 90 inside')
  const sized = setWallLengthMm(rect, 0, 6430)
  const resized = buildHouse(sized)
  assert(resized.walls[0]?.lengthMm === 6430, `typed wall ${resized.walls[0]?.lengthMm}`)
  assert(resized.walls[2]?.lengthMm === 6430, `opposite wall follows, got ${resized.walls[2]?.lengthMm}`)
  assert(resized.walls[1]?.lengthMm === 6000 && resized.walls[3]?.lengthMm === 6000, 'side walls keep their length')
  assert(sized.points[0].x === 0 && sized.points[0].y === 0, 'start corner stays')
  assert(Math.abs(sized.points[1].y) < 1e-6, 'wall keeps its direction')
  assert(Math.abs(sized.points[1].x - (6430 / 1000) * PX_PER_METER) < 1e-6, 'end slides to 6430 mm')
  assert(resized.corners.every((corner) => Math.abs((corner.interiorDeg ?? 0) - 90) < 0.1), 'typed length keeps the right angles')
  const deeper = buildHouse(setWallLengthMm(rect, 1, 8000))
  assert(deeper.walls[1]?.lengthMm === 8000 && deeper.walls[3]?.lengthMm === 8000, 'typed side sets both depths')
  assert(deeper.walls[0]?.lengthMm === 10000, 'typed side keeps the width')
  assert(setWallLengthMm(rect, 0, 50) === rect, 'a tiny length is refused')
  const houseL = buildHouse({ id: 'L', points: L, closed: true })
  const reflex = houseL.corners.find((corner) => (corner.interiorDeg ?? 0) > 180)
  const analyzed = reflex ? cornerAt(L, reflex.index, Math.sign(signedArea(L)) || 1) : null
  assert(
    reflex != null && analyzed != null && Math.abs(reflex.interiorDeg! - analyzed.interiorDeg) < 0.01,
    'house corner matches the roof angle',
  )
}

console.log('house plan engine')
{
  const plan = houseFromPixels(
    'plan',
    [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 240 },
      { x: 0, y: 240 },
    ],
    true,
  )
  const contour = exteriorContour(plan)
  assert(contour != null && contour.closed && contour.pointIds.length === 4, 'exterior contour is its own object')
  assert(plan.points[0]?.id === 'P-01' && plan.walls[0]?.id === 'W-01', 'points and walls have their own ids')
  assert(plan.walls.every((wall) => wall.type === 'exterior' && wall.thicknessMm === 300 && wall.heightMm === 2700), 'exterior wall carries thickness and height')
  assert(getContourOrientation(plan, contour!.id) === 'ccw', 'rectangle orientation')
  assert(Math.abs(getPolygonArea(plan.points) - 10000 * 6000) < 1, 'area is 60 m2 in square millimetres')
  assert(validateContour(plan, contour!.id).length === 0, 'rectangle validates')
  const sized = setWallLength(plan, 'W-01', 6430)
  assert(Math.round(getWallLength(sized, 'W-01')) === 6430, 'model wall takes 6430 mm')
  assert(Math.round(getWallLength(sized, 'W-03')) === 6430, 'opposite model wall follows')
  assert(Math.round(getWallLength(sized, 'W-02')) === 6000, 'model side stays')
  const ring = roofRingPx(sized)
  assert(ring.length === 4 && Math.abs(ring[1].x - (6430 / 1000) * PX_PER_METER) < 1e-6, 'roof ring is only the exterior')
  const linked = createWall(plan, 'P-01', 'P-03', 'interior')
  assert(!('error' in linked), 'interior wall can join two points')
  if (!('error' in linked)) {
    assert(interiorWalls(linked.model).length === 1, 'interior wall is stored')
    assert(roofRingPx(linked.model).length === 4, 'interior wall stays out of the roof ring')
    assert(contourFromHouse(linked.model)?.points.length === 4, 'drawn contour ignores the interior wall')
  }
  const locked = setPointLock(plan, 'P-02', 'x', true)
  const stayed = movePoint(locked, 'P-02', 1000, 0)
  assert(stayed.points.find((point) => point.id === 'P-02')?.xMm === 10000, 'locked X does not move')
  const triangle = deleteWall(plan, 'W-02')
  assert(!triangle.error && exteriorWalls(triangle.model).length === 3, 'deleting one wall leaves a triangle')
  const tooSmall = deleteWall(triangle.model, exteriorWalls(triangle.model)[0].id)
  assert(tooSmall.error != null, 'a contour cannot fall below 3 walls')
  const bow = houseFromPixels(
    'bow',
    [
      { x: 0, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
      { x: 200, y: 0 },
    ],
    true,
  )
  assert(exteriorContour(bow) == null, 'a self-crossing ring is refused')
  const face = offsetRing(
    [
      { xMm: 0, yMm: 0 },
      { xMm: 1000, yMm: 0 },
      { xMm: 1000, yMm: 1000 },
      { xMm: 0, yMm: 1000 },
    ],
    100,
  )
  assert(face != null && Math.abs(face[0].xMm - -100) < 1 && Math.abs(face[0].yMm - -100) < 1, 'wall face sits outside the centre line')
  const snap = snapMillimetres(
    { xMm: 20, yMm: 10 },
    [{ xMm: 0, yMm: 0 }],
    [],
    null,
    false,
    40,
  )
  assert(snap?.kind === 'endpoint' && snap.point.xMm === 0, 'snap finds an endpoint')
}

console.log('house model 2')
{
  const plan = houseFromPixels(
    'plan',
    [
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 400, y: 240 },
      { x: 0, y: 240 },
    ],
    true,
  )
  const project = createProject('PR-01', plan)
  const volume = project.house.volumes[0]
  assert(volume?.id === 'V-01' && volume.type === 'main' && volume.name === 'Основной объём', 'main volume')
  assert(volume?.elevationMm === 0 && volume.wallHeightMm === 2700, 'volume height and level')
  assert(plan.walls.every((wall) => wall.volumeId === 'V-01'), 'walls belong to the volume')
  assert(plan.referencePoints.length === 0 && plan.axes.length === 0, 'reference points and axes start empty')
  const segments = wallSegments(plan)
  assert(segments.length === 4 && segments[0]?.id === 'S-01' && Math.round(segments[0].lengthMm) === 10000, 'wall segments keep wall ids')
  const input = roofInputFromHouse(plan)
  const viaModel = buildRoofFromHouse(plan)
  const direct = input ? buildRoof(input.points, input.settings) : null
  const ridgeOf = (roof: { skeleton: { kind: string; lengthM: number }[] } | null) =>
    roof?.skeleton.find((edge) => edge.kind === 'ridge')?.lengthM ?? -1
  assert(input != null && input.zoneId === 'Z-01' && input.settings.mode === 'hip' && input.settings.pitchDeg === 30, 'adapter reads the main zone')
  assert(input != null && Math.abs(input.settings.eaveOverhangM - 0.4) < 1e-9, 'zone eave is 400 mm')
  assert(viaModel != null && direct != null && viaModel.ok && Math.abs(ridgeOf(viaModel) - ridgeOf(direct)) < 1e-9, 'adapter matches buildRoof')
  assert(viaModel != null && viaModel.members.length === direct?.members.length, 'adapter keeps the member count')

  const bayed = defineBay(plan, {
    kind: 'rectangular',
    wallIds: ['W-01'],
    projectionMm: 1200,
    widthMm: 2400,
    depthMm: 1200,
    pitchDeg: 20,
  })
  assert(!('error' in bayed), 'rectangular bay is stored')
  if (!('error' in bayed)) {
    const bay = bayed.model.bays[0]
    const bayZone = bayed.model.roofZones.find((zone) => zone.id === bay?.roofZoneIds[0])
    assert(bay?.id === 'BAY-01' && bay.type === 'rectangular' && bay.volumeId !== 'V-01', 'bay is its own volume')
    assert(bayZone?.slopeDeg === 20 && bayZone.volumeId === bay?.volumeId, 'bay keeps its own roof zone')
    assert(roofRingPx(bayed.model).length === 4, 'bay does not replace the exterior ring')
    const bayInput = roofInputFromHouse(bayed.model)
    assert(bayInput?.zoneId === 'Z-01' && bayInput.settings.pitchDeg === 30, 'main zone still drives the solver')
    assert(bayInput?.settings.bayWalls?.[0] === 0, 'bay wall reaches the solver by id')
    const polygonal = defineBay(plan, {
      kind: 'polygonal',
      wallIds: ['W-02'],
      projectionMm: 800,
      widthMm: 1800,
      depthMm: 800,
    })
    assert(!('error' in polygonal) && polygonal.model.bays[0]?.type === 'polygonal', 'polygonal bay is a record')
  }
  assert('error' in defineBay(plan, { kind: 'rectangular', wallIds: [], projectionMm: 1, widthMm: 1, depthMm: 1 }), 'bay needs a wall')

  const added = defineAddition(plan, { parentVolumeId: 'V-01', connectionWallIds: ['W-03'], pitchDeg: 15 })
  assert(!('error' in added), 'addition is stored')
  if (!('error' in added)) {
    const addition = added.model.additions[0]
    assert(addition?.id === 'ADD-01' && addition.parentVolumeId === 'V-01', 'addition names its parent volume')
    assert(added.model.volumes.some((item) => item.id === addition?.volumeId && item.type === 'addition'), 'addition volume')
    assert(roofRingPx(added.model).length === 4, 'addition stays off the exterior ring')
    assert(roofInputFromHouse(added.model)?.zoneId === 'Z-01', 'addition zone does not replace the main roof')
  }

  const zoned = setRoofZone(plan, 'Z-01', { roofType: 'gable', slopeDeg: 35, gableWallIds: ['W-02'] })
  const gableInput = roofInputFromHouse(zoned)
  const gableRoof = buildRoofFromHouse(zoned)
  assert(gableInput?.settings.mode === 'gable' && gableInput.settings.gableWall === 1 && gableInput.settings.pitchDeg === 35, 'gable zone names a wall id')
  assert(gableRoof?.modeUsed === 'gable' && gableRoof.ok, 'existing solver builds that gable')
  const shed = setRoofZone(plan, 'Z-01', { roofType: 'shed' })
  assert(shed.roofZones[0]?.roofType === 'shed' && roofInputFromHouse(shed)?.settings.mode === 'hip', 'shed stays on the zone until the solver grows')
}

console.log('all roof checks passed')
