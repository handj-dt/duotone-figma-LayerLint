import type { LayerNode, Violation } from '../types'

const ASSET_SUFFIX = /_asset$/i
const TEXT_GROUP_SUFFIX = /(?:^|_)text_group$/i

export function checkHierarchy(node: LayerNode): Violation | null {
  const name = node.name

  if (ASSET_SUFFIX.test(name) && node.children && node.children.length > 0) {
    return {
      nodeId: node.id,
      ruleId: 'hierarchy',
      oldName: node.name,
      needsAI: false,
      reason: `aaa_asset은 leaf여야 하는데 자식 ${node.children.length}개를 가짐`,
    }
  }

  if (TEXT_GROUP_SUFFIX.test(name) && node.children) {
    const nonText = node.children.filter((c) => c.type !== 'TEXT')
    if (nonText.length > 0) {
      return {
        nodeId: node.id,
        ruleId: 'hierarchy',
        oldName: node.name,
        needsAI: false,
        reason: `text_group은 텍스트 자식만 가져야 하는데 비텍스트 자식 ${nonText.length}개 발견`,
      }
    }
  }

  return null
}
