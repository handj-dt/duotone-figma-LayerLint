import { DEFAULT_AI_ENDPOINT } from './local-config'

// ── 런타임 설정 (UI에서 변경 가능) ────────────────────────────────────────────

let baseUrl: string = DEFAULT_AI_ENDPOINT

export const MODELS = {
  exaone: 'exaone3.5:7.8b',
  qwen: 'qwen2.5:7b-instruct',
} as const

let currentModel: string = MODELS.exaone

export function setBaseUrl(url: string): void {
  baseUrl = url.replace(/\/+$/, '')
}
export function getBaseUrl(): string {
  return baseUrl
}
export function setModel(model: string): void {
  currentModel = model
}
export function getModel(): string {
  return currentModel
}

export async function fetchInstalledModels(): Promise<string[]> {
  const res = await fetch(`${baseUrl}/api/tags`)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`HTTP ${res.status} ${text}`)
  }
  const json = await res.json()
  if (!Array.isArray(json?.models)) return []
  return json.models
    .map((m: { name?: unknown }) => m.name)
    .filter((n: unknown): n is string => typeof n === 'string')
}

// ── 텍스트 분류 ────────────────────────────────────────────────────────────────

export const TEXT_ROLES = [
  'headline-text',
  'title-text',
  'sub-text',
  'body-text',
  'caption-text',
  'eyebrow-text',
  'label-text',
] as const

export type TextRole = (typeof TEXT_ROLES)[number]
export type ClassifyResult = { role: TextRole; confidence: number }

const TEXT_SYSTEM_PROMPT = `당신은 Figma 디자인의 텍스트 레이어 역할을 분류합니다.
다음 7개 중 정확히 하나로 분류하세요:
- headline-text: 섹션의 대제목 (예: KV Title, Section Title)
- title-text: 콘텐츠의 제목 (예: Card Title)
- sub-text: title 하위 부가 설명 (예: Date, Place, Price)
- body-text: title/sub 하위 본문 서술 (예: Description, Explanation)
- caption-text: body 하위 부가 설명 (예: Disclaimer, Policy)
- eyebrow-text: title/headline 상단의 짧은 안내 (예: Sub text 위 라벨)
- label-text: 클릭 가능한 짧은 텍스트 (예: Menu, CTA, Chips, 버튼)

응답은 반드시 다음 JSON만 출력하세요:
{"role": "<위 7개 중 하나>", "confidence": <0과 1 사이 실수>}

설명·코멘트·자연어 응답은 절대 포함하지 마세요.`

export async function classifyText(content: string): Promise<ClassifyResult> {
  const body = {
    model: currentModel,
    messages: [
      { role: 'system', content: TEXT_SYSTEM_PROMPT },
      { role: 'user', content: `텍스트: "${content}"` },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
  }
  return callOllama(body, (parsed) => {
    if (typeof parsed.role !== 'string' || !TEXT_ROLES.includes(parsed.role as TextRole)) {
      throw new Error(`예상 외 role: ${parsed.role}`)
    }
    return {
      role: parsed.role as TextRole,
      confidence: Number(parsed.confidence ?? 0),
    }
  })
}

// ── 구조 분류 (단계 3-3, role만 + 배치 + index 매칭) ──────────────────────────

export const STRUCTURAL_ROLES = [
  'asset',
  'text_group',
  'list',
  'area',
  'container',
  'section',
] as const

export type StructuralRole = (typeof STRUCTURAL_ROLES)[number]

export type StructureContext = {
  name: string
  type: string
  parentName: string
  childCount: number
  childTypes: string[]
  childTexts: string[]
}

const STRUCTURE_BATCH_PROMPT = `당신은 Figma 디자인의 구조 노드(프레임/컴포넌트/그룹) 여러 개의 [role]을 분류합니다.

[role] 다음 6개 중 정확히 하나:
- asset: 가장 기본 (이미지/비디오/단순 leaf shape, 자식 없음 또는 단순 도형만)
- text_group: 자식이 **모두 TEXT**인 그룹
- list: 자식 ≥3개이고 자식들이 동일 종류(같은 FRAME/GROUP/INSTANCE)로 반복
- area: 다른 종류 자식이 결합되어 하나의 시각/기능 그룹 (예: TEXT + IMAGE + BUTTON)
- container: area/text_group 등 그룹들을 감싸는 더 큰 영역
- section: 페이지의 주요 섹션, 최상위

판별 우선순위 (위부터 적용):
1. 자식이 모두 TEXT → text_group
2. 자식이 모두 단순 shape(RECTANGLE/LINE/VECTOR/ELLIPSE 등) → asset
3. 자식 ≥3개이고 모두 동일한 FRAME/GROUP/INSTANCE → list
4. 다양한 종류의 자식이 결합되어 한 화면 단위 → area
5. area/text_group을 감싸는 더 큰 영역 → container
6. 페이지 최상위 또는 가장 큰 단위 → section

입력에 'TEXT×3, RECTANGLE×2'처럼 자식 타입별 개수가 명시됩니다. 그 수치를 보고 위 우선순위대로 결정하세요.

응답은 반드시 다음 JSON만 출력하세요. 요청에서 받은 **모든 노드**에 대해 input과 같은 개수로 결과를 반환:
{"items": [{"index": <1부터, 입력 순서>, "role": "<6개 중 하나>"}, ...]}

설명·코멘트·자연어 응답 절대 포함하지 마세요.`

export async function classifyStructureRolesBatch(
  contexts: StructureContext[],
): Promise<(StructuralRole | null)[]> {
  const userContent =
    `다음 ${contexts.length}개 노드의 role을 입력 순서대로 분류:\n\n` +
    contexts
      .map(
        (c, i) =>
          `[${i + 1}] 부모: ${c.parentName} / 이름: ${c.name} / 타입: ${c.type} / 자식 수: ${c.childCount} / 자식 타입: ${c.childTypes.join(',') || '없음'} / 텍스트: ${
            c.childTexts.length > 0
              ? c.childTexts
                  .slice(0, 3)
                  .map((t) => `"${t.slice(0, 30)}"`)
                  .join(', ')
              : '없음'
          }`,
      )
      .join('\n')

  const body = {
    model: currentModel,
    messages: [
      { role: 'system', content: STRUCTURE_BATCH_PROMPT },
      { role: 'user', content: userContent },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  }

  return callOllama(body, (parsed) => {
    if (!Array.isArray(parsed.items)) {
      throw new Error(`예상 외 응답: items 배열 없음`)
    }
    const out: (StructuralRole | null)[] = new Array(contexts.length).fill(null)
    for (const it of parsed.items) {
      const idx = Number(it.index)
      if (!Number.isInteger(idx) || idx < 1 || idx > contexts.length) continue
      if (
        typeof it.role !== 'string' ||
        !STRUCTURAL_ROLES.includes(it.role as StructuralRole)
      )
        continue
      out[idx - 1] = it.role as StructuralRole
    }
    return out
  })
}

// ── Leaf 이름 판별 (의도 명명 vs lazy 자동/파일명) ────────────────────────────

export type LeafNameVerdict = 'meaningful' | 'lazy'

const LEAF_NAME_JUDGE_PROMPT = `당신은 Figma 디자인의 leaf 노드(이미지·아이콘·단순 도형) 이름이
디자이너가 의도를 갖고 명명한 것인지(meaningful) 자동·임시 이름인지(lazy) 평가합니다.

- meaningful: 의미·역할이 드러나는 이름 (예: "hero-bg", "logo", "icon-cart", "thumbnail",
  "play-icon", "btn-arrow", "divider-line")
- lazy: 파일명·자동 생성·임시 이름 (예: "image.png", "image", "image (1)", "untitled",
  "asset", "img1", "Rectangle Copy", "스크린샷 2024-01-01.png", "DSC_1234.jpg")

응답은 반드시 다음 JSON만, 입력의 모든 항목에 대해 입력 순서대로:
{"items": [{"index": <1부터>, "verdict": "meaningful" | "lazy"}, ...]}

설명·코멘트·자연어 응답 절대 포함하지 마세요.`

export async function judgeLeafNamesBatch(
  names: string[],
): Promise<(LeafNameVerdict | null)[]> {
  const userContent =
    `다음 ${names.length}개 이름을 입력 순서대로 평가:\n\n` +
    names.map((n, i) => `[${i + 1}] "${n}"`).join('\n')

  const body = {
    model: currentModel,
    messages: [
      { role: 'system', content: LEAF_NAME_JUDGE_PROMPT },
      { role: 'user', content: userContent },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  }

  return callOllama(body, (parsed) => {
    if (!Array.isArray(parsed.items)) {
      throw new Error(`예상 외 응답: items 배열 없음`)
    }
    const out: (LeafNameVerdict | null)[] = new Array(names.length).fill(null)
    for (const it of parsed.items) {
      const idx = Number(it.index)
      if (!Number.isInteger(idx) || idx < 1 || idx > names.length) continue
      if (it.verdict !== 'meaningful' && it.verdict !== 'lazy') continue
      out[idx - 1] = it.verdict
    }
    return out
  })
}

// ── 공통 Ollama 호출 ──────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function callOllama<T>(body: unknown, parse: (parsed: any) => T): Promise<T> {
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`AI 호출 실패: ${res.status} ${text}`)
  }
  const json = await res.json()
  const message: string = json.choices?.[0]?.message?.content ?? ''
  const match = message.match(/\{[\s\S]*\}/)
  if (!match) throw new Error(`JSON 추출 실패: ${message}`)
  const parsed = JSON.parse(match[0])
  return parse(parsed)
}
