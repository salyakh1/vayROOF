export type {
  AddedTimber,
  CornerKind,
  Edge,
  NodeShift,
  PlanAnalysis,
  RafterHit,
  RidgeEdit,
  RidgeEndStretch,
  RidgeTune,
  RoofFace,
  RoofMode,
  RoofModel,
  RoofNode,
  RoofSettings,
  SkeletonEdge,
  SkeletonKind,
  TimberMember,
  TimberType,
} from './roof/types'
export { analyzePlan } from './roof/analyze'
export { roofHeightAt } from './roof/faces'
export { boardMarks, formatMm, metersToMm, pxToMm, roofElements, type RoofElement, type RoofSections } from './roof/elements'
export { bindingDimensions, chainsFrom, dimensionChains, dimensionOutside, type Dimension } from './roof/dimensions'
export {
  elementCard,
  elementGraph,
  hitGraphElement,
  referencesOf,
  sideClearances,
  type ElementGraph,
  type ElementReference,
  type GraphElement,
  type GraphKind,
  type PlanSide,
  type ReferenceType,
} from './roof/references'
export { skeletonJoints, type SkeletonJoint } from './roof/skeleton'
export { validateRoof } from './roof/validate'
export { buildRoof, defaultRoofSettings, gableEndIndices, memberTitle } from './roof/build'
export {
  applyNodeShifts,
  applyRidgeEdit,
  applyRidgeEnds,
  applyRidgeTunes,
  findMemberAt,
  hitRidgeHandle,
  longestRidgeIndex,
  missingHipCorners,
  pitchForRidgeHeight,
  ridgeIdentity,
  roofNodes,
  unshiftPoint,
  withAddedMembers,
  withCornerHips,
} from './roof/edits'
