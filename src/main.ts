import { emit, on, showUI } from '@create-figma-plugin/utilities'
import {
  classifyStructureRolesBatch,
  classifyText,
  fetchInstalledModels,
  getBaseUrl,
  getModel,
  judgeLeafNamesBatch,
  setBaseUrl,
  setModel,
  type LeafNameVerdict,
  type StructuralRole,
  type StructureContext,
  type TextRole,
} from './ai'
import { DEFAULT_GROUND_RULES } from './default-rules'
import { analyze } from './rules'
import {
  getTelemetrySettings,
  loadTelemetrySettings,
  saveTelemetrySettings,
  sendEvent,
  type TelemetrySettings,
} from './telemetry'
import { countNodes, extractTree } from './tree'
import type { LayerNode } from './types'

type ChangeItem = { nodeId: string; oldName: string; newName: string }

// INSTANCE는 master 이름을 따라가는 게 자연스러우므로 분류 대상에서 제외.
const STRUCTURAL_NODE_TYPES: ReadonlyArray<string> = [
  'FRAME',
  'COMPONENT',
  'COMPONENT_SET',
  'GROUP',
  'SECTION',
]

const LEAF_SHAPE_TYPES = new Set<string>([
  'RECTANGLE',
  'LINE',
  'VECTOR',
  'STAR',
  'ELLIPSE',
  'POLYGON',
  'BOOLEAN_OPERATION',
  'SLICE',
])

// Figma가 자동 부여하는 기본 leaf 이름 패턴.
// 디자이너가 의도적으로 명명한 'hero-bg', 'logo' 등은 건드리지 않기 위함.
const LEAF_DEFAULT_NAME_BASES: Record<string, ReadonlyArray<string>> = {
  RECTANGLE: ['Rectangle'],
  LINE: ['Line'],
  VECTOR: ['Vector'],
  STAR: ['Star'],
  ELLIPSE: ['Ellipse'],
  POLYGON: ['Polygon'],
  SLICE: ['Slice'],
  BOOLEAN_OPERATION: ['Union', 'Subtract', 'Intersect', 'Exclude', 'Boolean'],
}

function isFigmaDefaultLeafName(name: string, type: string): boolean {
  const bases = LEAF_DEFAULT_NAME_BASES[type]
  if (!bases) return false
  const trimmed = name.trim()
  for (const base of bases) {
    if (new RegExp(`^${base}( \\d+)?$`).test(trimmed)) return true
  }
  return false
}

const STRUCTURE_BATCH_CHUNK_SIZE = 20
const LEAF_JUDGE_BATCH_CHUNK_SIZE = 30

// ── 영구 캐시 (figma.clientStorage) ───────────────────────────────────────────

const CACHE_STORAGE_KEY = 'LAYERLINT_CACHE_V1'
const CACHE_VERSION = 1

type CacheData = {
  version: number
  model: string
  text: Record<string, TextRole>
  structure: Record<string, StructuralRole>
  leafName?: Record<string, LeafNameVerdict>
}

const textClassifyCache = new Map<string, TextRole>()
const structureRoleCache = new Map<string, StructuralRole>()
const leafNameCache = new Map<string, LeafNameVerdict>()

function textCacheKey(content: string): string {
  return `${getModel()}|${content}`
}

function structureCacheKey(ctx: StructureContext): string {
  return `${getModel()}|${JSON.stringify({
    type: ctx.type,
    childCount: ctx.childCount,
    childTypes: [...ctx.childTypes].sort(),
    childTexts: ctx.childTexts,
  })}`
}

function leafNameCacheKey(name: string): string {
  return `${getModel()}|${name}`
}

let cacheLoadPromise: Promise<void> | null = null
function ensureCacheLoaded(): Promise<void> {
  if (!cacheLoadPromise) cacheLoadPromise = loadCache()
  return cacheLoadPromise
}

async function loadCache(): Promise<void> {
  try {
    const raw = (await figma.clientStorage.getAsync(CACHE_STORAGE_KEY)) as
      | CacheData
      | undefined
    if (!raw || raw.version !== CACHE_VERSION) {
      console.log('[LayerLint] 캐시 로드: 비어있음 (또는 version 불일치)')
      return
    }
    if (raw.model !== getModel()) {
      console.log(
        `[LayerLint] 캐시 로드 건너뜀 — 모델 변경됨 (저장된 ${raw.model} ≠ 현재 ${getModel()})`,
      )
      return
    }
    for (const [k, v] of Object.entries(raw.text)) textClassifyCache.set(k, v)
    for (const [k, v] of Object.entries(raw.structure)) structureRoleCache.set(k, v)
    for (const [k, v] of Object.entries(raw.leafName ?? {})) leafNameCache.set(k, v)
    console.log(
      `[LayerLint] 캐시 로드 완료 — 텍스트 ${textClassifyCache.size}, 구조 ${structureRoleCache.size}, leaf 이름 ${leafNameCache.size}건`,
    )
  } catch (e) {
    console.warn('[LayerLint] 캐시 로드 실패:', e)
  }
}

async function saveCache(): Promise<void> {
  try {
    const data: CacheData = {
      version: CACHE_VERSION,
      model: getModel(),
      text: Object.fromEntries(textClassifyCache),
      structure: Object.fromEntries(structureRoleCache),
      leafName: Object.fromEntries(leafNameCache),
    }
    await figma.clientStorage.setAsync(CACHE_STORAGE_KEY, data)
    console.log(
      `[LayerLint] 캐시 저장 — 텍스트 ${textClassifyCache.size}, 구조 ${structureRoleCache.size}, leaf 이름 ${leafNameCache.size}건`,
    )
  } catch (e) {
    console.warn('[LayerLint] 캐시 저장 실패:', e)
  }
}

// ── busy/ready 이벤트 헬퍼 ────────────────────────────────────────────────────

function busy(label: string) {
  emit('BUSY', { label })
}
function ready() {
  emit('READY')
}

// ── 공용 ──────────────────────────────────────────────────────────────────────

function buildPageTree(): LayerNode {
  const page = figma.currentPage
  return {
    id: page.id,
    name: page.name,
    type: page.type,
    children: page.children.map(extractTree),
  }
}

function handleExtractTree() {
  busy('레이어 정보 수집 중...')
  try {
    const tree = buildPageTree()
    const total = (tree.children ?? []).reduce((s, c) => s + countNodes(c), 0)
    console.log('[LayerLint] 페이지:', tree.name)
    console.log('[LayerLint] 총 레이어 수(페이지 제외):', total)
    console.log('[LayerLint] 트리 JSON:\n' + JSON.stringify(tree, null, 2))
    emit('EXTRACT_TREE_RESULT', { pageName: tree.name, totalNodes: total })
  } finally {
    ready()
  }
}

function handleAnalyze() {
  busy('이름 검사 중...')
  try {
    const tree = buildPageTree()
    const violations = analyze(tree)
    const byRule: Record<string, number> = {}
    for (const v of violations) byRule[v.ruleId] = (byRule[v.ruleId] ?? 0) + 1

    const autoItems: ChangeItem[] = []
    for (const v of violations) {
      if (v.newName !== undefined && !v.needsAI) {
        autoItems.push({ nodeId: v.nodeId, oldName: v.oldName, newName: v.newName })
      }
    }

    console.log('[LayerLint] 룰 분석 결과')
    console.log('  페이지:', tree.name)
    console.log('  위반 합계:', violations.length)
    for (const [rule, count] of Object.entries(byRule)) {
      console.log(`  [${rule}] ${count}건`)
    }
    console.log('[LayerLint] 자동 적용 가능 후보:', autoItems.length)

    emit('ANALYZE_RESULT', {
      pageName: tree.name,
      total: violations.length,
      byRule,
      autoItems,
    })
    sendEvent(
      'ruleAnalyze',
      { total: violations.length, byRule, autoCandidates: autoItems.length },
      getModel(),
    )
  } finally {
    ready()
  }
}

async function handleClassify() {
  busy('글자 정리 준비 중...')
  console.log('[LayerLint] CLASSIFY 시작')
  try {
    await ensureCacheLoaded()

    const tree = buildPageTree()
    const violations = analyze(tree)
    const textViolations = violations.filter((v) => v.ruleId === 'text-suffix')
    console.log(`[LayerLint] AI 분류 대상 ${textViolations.length}건`)

    const items: ChangeItem[] = []
    let cacheHits = 0
    let aiCalls = 0
    let failed = 0
    for (let i = 0; i < textViolations.length; i++) {
      busy(`글자 정리 중 ${i + 1}/${textViolations.length}`)
      const v = textViolations[i]
      try {
        const node = await figma.getNodeByIdAsync(v.nodeId)
        if (!node || node.removed || node.type !== 'TEXT') {
          failed++
          console.warn(`[LayerLint] 분류 건너뜀 — 텍스트 노드 아님/삭제됨: ${v.nodeId}`)
          continue
        }
        const characters = (node as TextNode).characters
        const key = textCacheKey(characters)

        const cached = textClassifyCache.get(key)
        let role: TextRole
        if (cached !== undefined) {
          role = cached
          cacheHits++
        } else {
          const result = await classifyText(characters)
          role = result.role
          textClassifyCache.set(key, role)
          aiCalls++
        }

        items.push({ nodeId: v.nodeId, oldName: v.oldName, newName: role })
        const preview = characters.length > 40 ? characters.slice(0, 40) + '…' : characters
        const tag = cached !== undefined ? '캐시' : 'AI'
        console.log(
          `[LayerLint] 분류 [${items.length + failed}/${textViolations.length}] (${tag}) "${preview}" → ${role}`,
        )
      } catch (e) {
        failed++
        console.warn(`[LayerLint] 분류 실패 — ${v.nodeId} "${v.oldName}":`, e)
      }
    }

    console.log(
      `[LayerLint] CLASSIFY 완료: ${items.length}건 (캐시 hit ${cacheHits}, AI 호출 ${aiCalls}, 실패 ${failed}, 대상 ${textViolations.length})`,
    )

    if (aiCalls > 0) await saveCache()

    emit('CLASSIFY_RESULT', {
      succeeded: items.length,
      failed,
      total: textViolations.length,
      items,
    })
    sendEvent(
      'aiTextClassify',
      {
        succeeded: items.length,
        failed,
        total: textViolations.length,
        cacheHits,
        aiCalls,
      },
      getModel(),
    )
  } catch (e) {
    console.error('[LayerLint] CLASSIFY 처리 중 오류:', e)
    emit('CLASSIFY_RESULT', { succeeded: 0, failed: -1, total: 0, items: [] })
  } finally {
    ready()
  }
}

// ── 단계 3-3: 구조 분류 (재귀 + 결정론 + 캐시 + AI 배치) ──────────────────────

function gatherTextDescendants(root: BaseNode, max: number): string[] {
  const result: string[] = []
  const queue: BaseNode[] = [root]
  while (queue.length > 0 && result.length < max) {
    const n = queue.shift() as BaseNode
    if (n.type === 'TEXT') {
      result.push((n as TextNode).characters)
      if (result.length >= max) break
    }
    if ('children' in n) {
      const children = (n as unknown as { children: readonly BaseNode[] }).children
      for (const c of children) queue.push(c)
    }
  }
  return result
}

// 구조 노드(FRAME/GROUP/SECTION/COMPONENT/COMPONENT_SET)와 leaf 노드(RECTANGLE/VECTOR/…)를
// 재귀로 함께 수집. leaf는 모두 수집한 뒤 핸들러에서:
//   - Figma 기본 이름(Rectangle 23 등): 결정론 'asset'
//   - 커스텀 이름: AI로 meaningful/lazy 판별 → lazy만 'asset'으로 변경, meaningful은 보존
function collectClassifyTargets(
  root: BaseNode,
  structuralOut: SceneNode[],
  leafOut: SceneNode[],
): void {
  if (STRUCTURAL_NODE_TYPES.includes(root.type)) {
    structuralOut.push(root as SceneNode)
  } else if (LEAF_SHAPE_TYPES.has(root.type)) {
    leafOut.push(root as SceneNode)
  }
  if ('children' in root) {
    const children = (root as unknown as { children: readonly BaseNode[] }).children
    for (const c of children) collectClassifyTargets(c, structuralOut, leafOut)
  }
}

function deterministicRole(
  childTypeCounts: Record<string, number>,
): StructuralRole | null {
  const types = Object.keys(childTypeCounts)
  const total = Object.values(childTypeCounts).reduce((s, n) => s + n, 0)
  if (total === 0) return 'asset'
  if (types.length === 1 && types[0] === 'TEXT') return 'text_group'
  if (types.every((t) => LEAF_SHAPE_TYPES.has(t))) return 'asset'
  return null
}

async function handleClassifyStructure() {
  busy('프레임 수집 중...')
  console.log('[LayerLint] CLASSIFY_STRUCTURE 시작 (재귀 + 결정론 + 캐시 + AI)')
  try {
    await ensureCacheLoaded()

    const selection = figma.currentPage.selection
    if (selection.length === 0) {
      console.warn(
        '[LayerLint] 선택 없음 — 프레임/오토레이아웃/컴포넌트/그룹을 먼저 선택해 주세요',
      )
      emit('CLASSIFY_STRUCTURE_RESULT', { succeeded: 0, failed: 0, total: 0, items: [] })
      return
    }

    const structuralCollected: SceneNode[] = []
    const leafCollected: SceneNode[] = []
    for (const sel of selection) {
      collectClassifyTargets(sel, structuralCollected, leafCollected)
    }
    const dedup = (arr: SceneNode[]): SceneNode[] => {
      const seen = new Set<string>()
      return arr.filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)))
    }
    const structuralTargets = dedup(structuralCollected)
    const leafTargets = dedup(leafCollected)
    const totalTargets = structuralTargets.length + leafTargets.length

    if (totalTargets === 0) {
      console.warn('[LayerLint] 선택 안에 정리 대상(구조·leaf) 없음')
      emit('CLASSIFY_STRUCTURE_RESULT', { succeeded: 0, failed: 0, total: 0, items: [] })
      return
    }

    busy(`프레임 분석 중 (${totalTargets}개)`)
    const ctxs: StructureContext[] = []
    const detRoles: (StructuralRole | null)[] = []
    for (const n of structuralTargets) {
      const directChildren =
        'children' in n ? [...(n.children as readonly BaseNode[])] : []
      const counts: Record<string, number> = {}
      for (const c of directChildren) counts[c.type] = (counts[c.type] ?? 0) + 1
      ctxs.push({
        name: n.name,
        type: n.type,
        parentName: n.parent ? n.parent.name : '(root)',
        childCount: directChildren.length,
        childTypes: Object.entries(counts).map(([k, v]) => `${k}×${v}`),
        childTexts: gatherTextDescendants(n, 5),
      })
      detRoles.push(deterministicRole(counts))
    }

    const roles: (StructuralRole | null)[] = [...detRoles]
    const aiIndices: number[] = []
    const aiCtxs: StructureContext[] = []
    let cacheHits = 0
    for (let i = 0; i < structuralTargets.length; i++) {
      if (detRoles[i] !== null) continue
      const key = structureCacheKey(ctxs[i])
      const cached = structureRoleCache.get(key)
      if (cached !== undefined) {
        roles[i] = cached
        cacheHits++
        continue
      }
      aiIndices.push(i)
      aiCtxs.push(ctxs[i])
    }

    console.log(
      `[LayerLint] 분류 대상 ${totalTargets}건 (구조 ${structuralTargets.length} / leaf ${leafTargets.length}) — 구조 중 결정론 ${structuralTargets.length - aiIndices.length - cacheHits}, 캐시 hit ${cacheHits}, AI ${aiIndices.length}`,
    )

    const totalBatches = Math.ceil(aiCtxs.length / STRUCTURE_BATCH_CHUNK_SIZE)
    let aiCalls = 0
    for (let i = 0; i < aiCtxs.length; i += STRUCTURE_BATCH_CHUNK_SIZE) {
      const chunkCtx = aiCtxs.slice(i, i + STRUCTURE_BATCH_CHUNK_SIZE)
      const batchNum = Math.floor(i / STRUCTURE_BATCH_CHUNK_SIZE) + 1
      busy(`프레임 정리 중 ${batchNum}/${totalBatches}`)
      console.log(`[LayerLint] AI 배치 ${batchNum}: ${chunkCtx.length}건 호출`)
      try {
        const chunkRoles = await classifyStructureRolesBatch(chunkCtx)
        for (let j = 0; j < chunkRoles.length; j++) {
          const origIdx = aiIndices[i + j]
          const role = chunkRoles[j]
          if (role !== null) {
            roles[origIdx] = role
            structureRoleCache.set(structureCacheKey(ctxs[origIdx]), role)
            aiCalls++
          }
        }
      } catch (e) {
        console.warn(`[LayerLint] AI 배치 ${batchNum} 실패:`, e)
      }
    }

    busy('이름 정리 중...')
    type PreItem = { node: SceneNode; role: StructuralRole; parentId: string; order: number }
    const preItems: PreItem[] = []
    let failed = 0
    for (let i = 0; i < structuralTargets.length; i++) {
      const r = roles[i]
      if (r === null) {
        failed++
        console.warn(
          `[LayerLint] 분류 결과 누락 — ${structuralTargets[i].id} "${structuralTargets[i].name}"`,
        )
        continue
      }
      preItems.push({
        node: structuralTargets[i],
        role: r,
        parentId: structuralTargets[i].parent?.id ?? '(root)',
        order: i,
      })
    }
    // Leaf 분류:
    //   - Figma 기본 이름(Rectangle 23 등) → 결정론 'asset'
    //   - 커스텀 이름 → AI로 meaningful/lazy 판별. lazy만 'asset'으로 변경, meaningful은 보존(변경 제안 안 함)
    const defaultLeaves: SceneNode[] = []
    const customLeaves: SceneNode[] = []
    for (const n of leafTargets) {
      if (isFigmaDefaultLeafName(n.name, n.type)) defaultLeaves.push(n)
      else customLeaves.push(n)
    }

    const lazyLeaves: SceneNode[] = []
    let leafCacheHits = 0
    let leafAiCalls = 0
    let leafMeaningful = 0
    if (customLeaves.length > 0) {
      const verdicts: (LeafNameVerdict | null)[] = new Array(customLeaves.length).fill(null)
      const judgeIndices: number[] = []
      const judgeNames: string[] = []
      for (let i = 0; i < customLeaves.length; i++) {
        const cached = leafNameCache.get(leafNameCacheKey(customLeaves[i].name))
        if (cached !== undefined) {
          verdicts[i] = cached
          leafCacheHits++
        } else {
          judgeIndices.push(i)
          judgeNames.push(customLeaves[i].name)
        }
      }

      if (judgeNames.length > 0) {
        const totalJudgeBatches = Math.ceil(judgeNames.length / LEAF_JUDGE_BATCH_CHUNK_SIZE)
        for (let i = 0; i < judgeNames.length; i += LEAF_JUDGE_BATCH_CHUNK_SIZE) {
          const chunkNames = judgeNames.slice(i, i + LEAF_JUDGE_BATCH_CHUNK_SIZE)
          const batchNum = Math.floor(i / LEAF_JUDGE_BATCH_CHUNK_SIZE) + 1
          busy(`이름 평가 중 ${batchNum}/${totalJudgeBatches}`)
          console.log(
            `[LayerLint] leaf 이름 평가 배치 ${batchNum}: ${chunkNames.length}건 호출`,
          )
          try {
            const chunkResults = await judgeLeafNamesBatch(chunkNames)
            for (let j = 0; j < chunkResults.length; j++) {
              const origIdx = judgeIndices[i + j]
              const verdict = chunkResults[j]
              if (verdict !== null) {
                verdicts[origIdx] = verdict
                leafNameCache.set(
                  leafNameCacheKey(customLeaves[origIdx].name),
                  verdict,
                )
                leafAiCalls++
              }
            }
          } catch (e) {
            console.warn(`[LayerLint] leaf 이름 평가 배치 ${batchNum} 실패:`, e)
          }
        }
      }

      for (let i = 0; i < customLeaves.length; i++) {
        if (verdicts[i] === 'lazy') lazyLeaves.push(customLeaves[i])
        else if (verdicts[i] === 'meaningful') leafMeaningful++
        // null(평가 실패)은 안전하게 보존 — 변경 제안 안 함
      }
    }

    const finalLeafTargets = [...defaultLeaves, ...lazyLeaves]
    console.log(
      `[LayerLint] leaf 처리: 기본명 ${defaultLeaves.length}, lazy ${lazyLeaves.length}, meaningful 보존 ${leafMeaningful}, 캐시 hit ${leafCacheHits}, AI 호출 ${leafAiCalls}`,
    )

    finalLeafTargets.forEach((n, i) => {
      preItems.push({
        node: n,
        role: 'asset',
        parentId: n.parent?.id ?? '(root)',
        order: structuralTargets.length + i,
      })
    })

    const groups = new Map<string, PreItem[]>()
    for (const pi of preItems) {
      const key = `${pi.parentId} ${pi.role}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(pi)
    }

    const items: ChangeItem[] = []
    for (const [, gItems] of groups) {
      gItems.sort((a, b) => a.order - b.order)
      const single = gItems.length === 1
      gItems.forEach((it, idx) => {
        const suffix = single ? '' : `_${String(idx + 1).padStart(2, '0')}`
        const newName = `${it.role}${suffix}`
        items.push({ nodeId: it.node.id, oldName: it.node.name, newName })
        console.log(`[LayerLint] 분류: "${it.node.name}" → "${newName}" (role=${it.role})`)
      })
    }

    console.log(
      `[LayerLint] CLASSIFY_STRUCTURE 완료: ${items.length}건 (실패 ${failed}, 대상 ${totalTargets})`,
    )

    if (aiCalls > 0 || leafAiCalls > 0) await saveCache()

    emit('CLASSIFY_STRUCTURE_RESULT', {
      succeeded: items.length,
      failed,
      total: totalTargets,
      items,
    })
    sendEvent(
      'aiStructureClassify',
      {
        succeeded: items.length,
        failed,
        total: totalTargets,
        deterministic:
          structuralTargets.length - aiIndices.length - cacheHits + defaultLeaves.length,
        cacheHits: cacheHits + leafCacheHits,
        aiCalls: aiCalls + leafAiCalls,
        leaves: leafTargets.length,
        leafLazy: lazyLeaves.length,
        leafMeaningful,
      },
      getModel(),
    )
  } catch (e) {
    console.error('[LayerLint] CLASSIFY_STRUCTURE 처리 중 오류:', e)
    emit('CLASSIFY_STRUCTURE_RESULT', { succeeded: 0, failed: -1, total: 0, items: [] })
  } finally {
    ready()
  }
}

// ── 통합 적용 ─────────────────────────────────────────────────────────────────

async function handleApplyChanges(payload: { items: ChangeItem[] }) {
  busy('적용 준비 중...')
  console.log('[LayerLint] APPLY_CHANGES 시작')
  try {
    const items = payload?.items ?? []
    if (items.length === 0) {
      console.warn('[LayerLint] 적용할 항목 없음 — 체크박스로 항목 선택 필요')
      emit('APPLY_CHANGES_RESULT', { applied: 0, failed: 0, total: 0 })
      return
    }

    let applied = 0
    let failed = 0
    for (let i = 0; i < items.length; i++) {
      busy(`적용 중 ${i + 1}/${items.length}`)
      const it = items[i]
      try {
        const node = await figma.getNodeByIdAsync(it.nodeId)
        if (!node || node.removed) {
          failed++
          console.warn(`[LayerLint] 적용 실패 — 노드 없음/제거됨: ${it.nodeId} "${it.oldName}"`)
          continue
        }
        node.name = it.newName
        applied++
        console.log(`[LayerLint] 적용: "${it.oldName}" → "${it.newName}"`)
      } catch (e) {
        failed++
        console.warn(`[LayerLint] 적용 실패 — ${it.nodeId} "${it.oldName}":`, e)
      }
    }

    console.log(
      `[LayerLint] APPLY_CHANGES 완료: ${applied}건 (실패 ${failed}, 전체 ${items.length})`,
    )
    emit('APPLY_CHANGES_RESULT', { applied, failed, total: items.length })
    sendEvent('applyChanges', { applied, failed, total: items.length }, getModel())
  } catch (e) {
    console.error('[LayerLint] APPLY_CHANGES 처리 중 오류:', e)
    emit('APPLY_CHANGES_RESULT', { applied: 0, failed: -1, total: 0 })
  } finally {
    ready()
  }
}

// ── 캐시 초기화 (메모리 + 영구) ───────────────────────────────────────────────

async function handleClearCache() {
  const before = textClassifyCache.size + structureRoleCache.size + leafNameCache.size
  textClassifyCache.clear()
  structureRoleCache.clear()
  leafNameCache.clear()
  try {
    await figma.clientStorage.deleteAsync(CACHE_STORAGE_KEY)
  } catch (e) {
    console.warn('[LayerLint] 영구 캐시 삭제 실패:', e)
  }
  console.log(`[LayerLint] 캐시 초기화 (메모리 + 영구): ${before}건 삭제`)
  emit('CACHE_CLEARED', { cleared: before })
}

// ── 텔레메트리 설정 ───────────────────────────────────────────────────────────

async function handleTelemetryLoad() {
  const s = await loadTelemetrySettings()
  emit('TELEMETRY_SETTINGS', s)
}

async function handleTelemetrySave(payload: TelemetrySettings) {
  await saveTelemetrySettings(payload)
  emit('TELEMETRY_SETTINGS', getTelemetrySettings())
  console.log('[LayerLint] 텔레메트리 설정 저장:', getTelemetrySettings())
}

// ── AI 서버 설정 (endpoint + model, §9-6) ─────────────────────────────────────

const AI_SETTINGS_KEY = 'LAYERLINT_AI_SETTINGS'

let aiSettingsLoadPromise: Promise<void> | null = null
function ensureAiSettingsLoaded(): Promise<void> {
  if (!aiSettingsLoadPromise) aiSettingsLoadPromise = loadAiSettings()
  return aiSettingsLoadPromise
}

async function loadAiSettings(): Promise<void> {
  try {
    const raw = (await figma.clientStorage.getAsync(AI_SETTINGS_KEY)) as
      | { endpoint?: string; model?: string }
      | null
      | undefined
    if (raw?.endpoint) setBaseUrl(raw.endpoint)
    if (raw?.model) setModel(raw.model)
    console.log(
      `[LayerLint] AI 설정 로드 — endpoint=${getBaseUrl()}, model=${getModel()}`,
    )
  } catch (e) {
    console.warn('[LayerLint] AI 설정 로드 실패:', e)
  }
}

async function handleAiSettingsLoad() {
  await ensureAiSettingsLoaded()
  emit('AI_SETTINGS', { endpoint: getBaseUrl(), model: getModel() })
}

async function handleAiSettingsSave(payload: { endpoint: string; model: string }) {
  setBaseUrl(payload.endpoint)
  setModel(payload.model)
  try {
    await figma.clientStorage.setAsync(AI_SETTINGS_KEY, {
      endpoint: getBaseUrl(),
      model: getModel(),
    })
    console.log('[LayerLint] AI 설정 저장:', { endpoint: getBaseUrl(), model: getModel() })
  } catch (e) {
    console.warn('[LayerLint] AI 설정 저장 실패:', e)
  }
  emit('AI_SETTINGS', { endpoint: getBaseUrl(), model: getModel() })
}

async function handleFetchModels() {
  busy('모델 목록 불러오는 중...')
  try {
    await ensureAiSettingsLoaded()
    const models = await fetchInstalledModels()
    console.log('[LayerLint] 설치된 모델:', models)
    emit('MODELS_LIST', { models, error: null })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.warn('[LayerLint] 모델 목록 불러오기 실패:', e)
    emit('MODELS_LIST', { models: [], error: msg })
  } finally {
    ready()
  }
}

// ── 그라운드룰 사용자 입력 (1차: 저장만, 적용은 추후) ──────────────────────────

const GROUND_RULES_KEY = 'LAYERLINT_GROUND_RULES'

async function handleGroundRulesLoad() {
  try {
    const stored = (await figma.clientStorage.getAsync(GROUND_RULES_KEY)) as
      | string
      | null
      | undefined
    // clientStorage가 비어있으면(첫 사용) default 룰을 보여줌.
    // 사용자가 의도적으로 빈 문자열로 저장한 경우는 그대로 빈 문자열 유지.
    const text = typeof stored === 'string' ? stored : DEFAULT_GROUND_RULES
    emit('GROUND_RULES', { text })
  } catch (e) {
    console.warn('[LayerLint] 그라운드룰 로드 실패:', e)
    emit('GROUND_RULES', { text: DEFAULT_GROUND_RULES })
  }
}

async function handleGroundRulesSave(payload: { text: string }) {
  try {
    await figma.clientStorage.setAsync(GROUND_RULES_KEY, payload.text)
    console.log(`[LayerLint] 그라운드룰 저장 — ${payload.text.length}자`)
    emit('GROUND_RULES', { text: payload.text })
  } catch (e) {
    console.warn('[LayerLint] 그라운드룰 저장 실패:', e)
  }
}

function handleClose() {
  figma.closePlugin()
}

export default function () {
  on('EXTRACT_TREE', handleExtractTree)
  on('ANALYZE', handleAnalyze)
  on('CLASSIFY', handleClassify)
  on('CLASSIFY_STRUCTURE', handleClassifyStructure)
  on('APPLY_CHANGES', handleApplyChanges)
  on('CLEAR_CACHE', handleClearCache)
  on('TELEMETRY_LOAD', handleTelemetryLoad)
  on('TELEMETRY_SAVE', handleTelemetrySave)
  on('AI_SETTINGS_LOAD', handleAiSettingsLoad)
  on('AI_SETTINGS_SAVE', handleAiSettingsSave)
  on('FETCH_MODELS', handleFetchModels)
  on('GROUND_RULES_LOAD', handleGroundRulesLoad)
  on('GROUND_RULES_SAVE', handleGroundRulesSave)
  on('CLOSE', handleClose)
  ensureAiSettingsLoaded()
  ensureCacheLoaded()
  loadTelemetrySettings()
  showUI({ height: 720, width: 400, title: '듀오톤 레이어이름 도구' })
}
