import type { LayerNode, Violation } from '../types'

const TEXT_SUFFIXES = [
  'headline-text',
  'title-text',
  'sub-text',
  'body-text',
  'caption-text',
  'eyebrow-text',
  'label-text',
] as const

export function checkTextSuffix(node: LayerNode): Violation | null {
  if (node.type !== 'TEXT') return null
  const lower = node.name.toLowerCase()
  if (TEXT_SUFFIXES.some((s) => lower.endsWith(s))) return null
  return {
    nodeId: node.id,
    ruleId: 'text-suffix',
    oldName: node.name,
    needsAI: true,
    reason: '텍스트 노드는 7종 -text 접미사 중 하나여야 함 (의미 분류는 단계 3 AI)',
  }
}
