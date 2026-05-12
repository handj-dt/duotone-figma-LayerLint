import type { LayerNode, Violation } from '../types'

export function checkCase(node: LayerNode): Violation | null {
  if (node.type === 'PAGE') return null
  if (node.name === node.name.toLowerCase()) return null
  return {
    nodeId: node.id,
    ruleId: 'case',
    oldName: node.name,
    newName: node.name.toLowerCase(),
    needsAI: false,
    reason: '레이어/컴포넌트명은 소문자로 작성',
  }
}
