export type BayKind = 'rectangular' | 'polygonal'

/** Reserved for a later bay tool. The plan editor does not invent bays. */
export type Bay = {
  id: string
  type: BayKind
  pointIds: string[]
  wallIds: string[]
  volumeId: string
}
