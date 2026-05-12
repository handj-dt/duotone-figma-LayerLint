import type { LayerNode } from './types'

export function extractTree(node: BaseNode): LayerNode {
  const out: LayerNode = { id: node.id, name: node.name, type: node.type }
  if ('children' in node) {
    out.children = (node.children as readonly BaseNode[]).map(extractTree)
  }
  return out
}

export function countNodes(node: LayerNode): number {
  if (!node.children) return 1
  return 1 + node.children.reduce((s, c) => s + countNodes(c), 0)
}

export function walk(node: LayerNode, visit: (n: LayerNode) => void): void {
  visit(node)
  if (node.children) for (const c of node.children) walk(c, visit)
}
