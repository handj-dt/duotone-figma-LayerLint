import type { LayerNode, Violation } from '../types'

const HIERARCHY_TOKENS = ['section', 'container', 'area', 'list', 'asset'] as const

export function checkSeparator(node: LayerNode): Violation | null {
  if (node.type === 'PAGE' || node.type === 'TEXT') return null
  const name = node.name
  for (const token of HIERARCHY_TOKENS) {
    const re = new RegExp(`-${token}(?=$|[^a-z])`, 'i')
    if (re.test(name)) {
      const newName = name.replace(re, `_${token}`)
      return {
        nodeId: node.id,
        ruleId: 'separator',
        oldName: node.name,
        newName,
        needsAI: false,
        reason: `위계 접미사 _${token} 앞에는 -가 아닌 _를 사용`,
      }
    }
  }
  return null
}
