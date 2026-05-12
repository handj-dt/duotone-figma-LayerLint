import type { LayerNode, Violation } from '../types'
import { walk } from '../tree'
import { checkCase } from './case'
import { checkHierarchy } from './hierarchy'
import { checkSeparator } from './separator'
import { checkTextSuffix } from './text-suffix'

const rules: Array<(n: LayerNode) => Violation | null> = [
  checkCase,
  checkTextSuffix,
  checkHierarchy,
  checkSeparator,
]

export function analyze(tree: LayerNode): Violation[] {
  const violations: Violation[] = []
  walk(tree, (node) => {
    for (const rule of rules) {
      const v = rule(node)
      if (v) violations.push(v)
    }
  })
  return violations
}
