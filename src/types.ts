export type LayerNode = {
  id: string
  name: string
  type: string
  children?: LayerNode[]
}

export type RuleId = 'case' | 'text-suffix' | 'hierarchy' | 'separator'

export type Violation = {
  nodeId: string
  ruleId: RuleId
  oldName: string
  newName?: string
  needsAI: boolean
  reason: string
}
