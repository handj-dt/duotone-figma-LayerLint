import {
  Checkbox,
  Container,
  Dropdown,
  render,
  Text,
  Textbox,
  TextboxMultiline,
  VerticalSpace,
} from '@create-figma-plugin/ui'
import { emit, on } from '@create-figma-plugin/utilities'
import { ComponentChildren, Fragment, h } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { DEFAULT_AI_ENDPOINT, DEFAULT_TELEMETRY_ENDPOINT } from './local-config'

type ChangeItem = { nodeId: string; oldName: string; newName: string }
type AnalyzeResult = {
  pageName: string
  total: number
  byRule: Record<string, number>
  autoItems: ChangeItem[]
}
type ClassifyResult = { succeeded: number; failed: number; total: number; items: ChangeItem[] }
type StructureClassifyResult = {
  succeeded: number
  failed: number
  total: number
  items: ChangeItem[]
}
type ApplyResult = { applied: number; failed: number; total: number }
type BusyState = { label: string }
type TelemetrySettings = { endpoint: string | null; enabled: boolean }
type AiSettings = { endpoint: string; model: string }
type ModelsList = { models: string[]; error: string | null }
type GroundRules = { text: string }

// ── 살몬 레드 팔레트 + 다크 적응형 ────────────────────────────────────────────
// 살몬 primary 3종은 라이트/다크 공통. 옅은 살몬·배경·border는 prefers-color-scheme로 분기.
const BRAND_PRIMARY = '#FA8072'
const BRAND_PRIMARY_HOVER = '#FF8B7A'
const BRAND_PRIMARY_PRESSED = '#E06A5B'

// 아래는 모두 CSS variable 참조 — @media (prefers-color-scheme: dark)에서 자동 분기
const BRAND_SECONDARY = 'var(--ll-secondary)'
const BRAND_SECONDARY_HOVER = 'var(--ll-secondary-hover)'
const BRAND_SECONDARY_PRESSED = 'var(--ll-secondary-pressed)'
const BRAND_BG_TINT = 'var(--ll-bg-tint)'
const BG_STATUS = 'var(--ll-bg-status)'
const CARD_BG = 'var(--ll-card-bg)'
const SOFT_BORDER = 'var(--ll-soft-border)'
const APPLIED_BG = 'var(--ll-applied-bg)'
const APPLIED_BADGE = 'var(--ll-applied-badge)'
const TEXT_DIMMED = 'var(--ll-text-dimmed)'
const DISABLED_BG = 'var(--ll-disabled-bg)'
const DISABLED_TEXT = 'var(--ll-disabled-text)'

const THEME_CSS = `
  :root {
    /* figma brand color override (라이트/다크 공통 — 살몬 primary) */
    --figma-color-bg-brand: ${BRAND_PRIMARY};
    --figma-color-bg-brand-hover: ${BRAND_PRIMARY_HOVER};
    --figma-color-bg-brand-pressed: ${BRAND_PRIMARY_PRESSED};
    --figma-color-border-brand-strong: ${BRAND_PRIMARY};
    --figma-color-text-brand: ${BRAND_PRIMARY};
    --figma-color-text-onbrand: #ffffff;
    --figma-color-icon-brand: ${BRAND_PRIMARY};

    /* 라이트 모드 기본값 */
    --ll-card-bg: #FFFFFF;
    --ll-bg-status: #FAFAFA;
    --ll-bg-tint: #FFF5F0;
    --ll-secondary: #FFE5D6;
    --ll-secondary-hover: #FFD9C6;
    --ll-secondary-pressed: #FFCAB0;
    --ll-soft-border: #F0DDD0;
    --ll-applied-bg: #FAF4F0;
    --ll-applied-badge: #D9B8A8;
    --ll-text-dimmed: #9A9A9A;
    --ll-disabled-bg: #F0F0F0;
    --ll-disabled-text: #B0B0B0;
  }

  @media (prefers-color-scheme: dark) {
    :root {
      --ll-card-bg: #2A2A2A;
      --ll-bg-status: #232323;
      --ll-bg-tint: #2D1F1A;
      --ll-secondary: #4A3128;
      --ll-secondary-hover: #5A3D32;
      --ll-secondary-pressed: #6A4938;
      --ll-soft-border: #3D2D24;
      --ll-applied-bg: #1F1715;
      --ll-applied-badge: #5A4238;
      --ll-text-dimmed: #888888;
      --ll-disabled-bg: #2A2A2A;
      --ll-disabled-text: #555555;
    }
  }
`

// ── 룰 이름 영문 → 한국어 매핑 ────────────────────────────────────────────────
const RULE_LABEL: Record<string, string> = {
  case: '대소문자',
  'text-suffix': '글자 이름',
  hierarchy: '구조',
  separator: '구분자',
}

function BrandButton(props: {
  onClick?: () => void
  disabled?: boolean
  secondary?: boolean
  fullWidth?: boolean
  children: ComponentChildren
}) {
  const [hover, setHover] = useState(false)
  const [active, setActive] = useState(false)

  let bg: string, color: string
  if (props.disabled) {
    bg = DISABLED_BG
    color = DISABLED_TEXT
  } else if (props.secondary) {
    bg = active ? BRAND_SECONDARY_PRESSED : hover ? BRAND_SECONDARY_HOVER : BRAND_SECONDARY
    color = BRAND_PRIMARY
  } else {
    bg = active ? BRAND_PRIMARY_PRESSED : hover ? BRAND_PRIMARY_HOVER : BRAND_PRIMARY
    color = '#ffffff'
  }

  return (
    <button
      onClick={props.disabled ? undefined : props.onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => {
        setHover(false)
        setActive(false)
      }}
      onMouseDown={() => !props.disabled && setActive(true)}
      onMouseUp={() => setActive(false)}
      disabled={props.disabled}
      style={{
        width: props.fullWidth ? '100%' : 'auto',
        padding: '9px 16px',
        background: bg,
        color,
        border: 'none',
        borderRadius: '6px',
        fontSize: '12px',
        fontWeight: 600,
        cursor: props.disabled ? 'not-allowed' : 'pointer',
        transition: 'background 0.12s ease',
        fontFamily: 'inherit',
      }}
    >
      {props.children}
    </button>
  )
}

function StepCard(props: {
  num: number
  title: string
  hint?: string
  applied?: boolean
  children: ComponentChildren
}) {
  return (
    <div
      style={{
        padding: '14px 16px',
        border: `1px solid ${SOFT_BORDER}`,
        borderRadius: '10px',
        marginBottom: '12px',
        background: props.applied ? APPLIED_BG : CARD_BG,
        opacity: props.applied ? 0.75 : 1,
        transition: 'all 0.2s ease',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          marginBottom: props.hint ? '6px' : '12px',
        }}
      >
        <div
          style={{
            width: '24px',
            height: '24px',
            minWidth: '24px',
            borderRadius: '50%',
            background: props.applied ? APPLIED_BADGE : BRAND_PRIMARY,
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '11px',
            fontWeight: 700,
            transition: 'background 0.2s',
          }}
        >
          {props.num}
        </div>
        <div
          style={{
            fontSize: '13px',
            fontWeight: 600,
            color: props.applied ? TEXT_DIMMED : 'var(--figma-color-text)',
          }}
        >
          {props.title}
          {props.applied && (
            <span style={{ marginLeft: 8, fontSize: 11, color: BRAND_PRIMARY, fontWeight: 600 }}>
              · 완료
            </span>
          )}
        </div>
      </div>
      {props.hint && (
        <div
          style={{
            marginLeft: '34px',
            marginBottom: '12px',
            fontSize: '11px',
            color: TEXT_DIMMED,
          }}
        >
          {props.hint}
        </div>
      )}
      {props.children}
    </div>
  )
}

function ChangeListSection(props: {
  title: string
  emptyHint?: string
  items: ChangeItem[]
  isBusy: boolean
  onApplied?: () => void
}) {
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [lastApply, setLastApply] = useState<ApplyResult | null>(null)

  useEffect(() => {
    setChecked(new Set(props.items.map((it) => it.nodeId)))
    setLastApply(null)
  }, [props.items])

  const toggle = (nodeId: string, value: boolean) => {
    const next = new Set(checked)
    if (value) next.add(nodeId)
    else next.delete(nodeId)
    setChecked(next)
  }

  const toggleAll = (value: boolean) => {
    setChecked(value ? new Set(props.items.map((it) => it.nodeId)) : new Set())
  }

  const selectedItems = props.items.filter((it) => checked.has(it.nodeId))

  const handleApply = useCallback(() => {
    setLastApply(null)
    on('APPLY_CHANGES_RESULT', (r: ApplyResult) => {
      setLastApply(r)
      if (r.failed === 0 && r.applied > 0 && props.onApplied) {
        props.onApplied()
      }
    })
    emit('APPLY_CHANGES', { items: selectedItems })
  }, [selectedItems, props])

  if (props.items.length === 0) {
    return (
      <Fragment>
        <Text>
          <b>{props.title}</b>
        </Text>
        <VerticalSpace space="extraSmall" />
        <Text>{props.emptyHint ?? '먼저 위의 실행 버튼을 눌러주세요.'}</Text>
      </Fragment>
    )
  }

  return (
    <Fragment>
      <Text>
        <b>
          {props.title} — {checked.size}/{props.items.length}개 선택
        </b>
      </Text>
      <VerticalSpace space="extraSmall" />
      <Checkbox value={checked.size === props.items.length} onValueChange={toggleAll}>
        <Text>전체 선택/해제</Text>
      </Checkbox>
      <VerticalSpace space="extraSmall" />
      <div
        style={{
          maxHeight: '160px',
          overflowY: 'auto',
          padding: '8px 10px',
          border: `1px solid ${SOFT_BORDER}`,
          borderRadius: '6px',
          background: CARD_BG,
        }}
      >
        {props.items.map((it) => (
          <div key={it.nodeId} style={{ padding: '2px 0' }}>
            <Checkbox
              value={checked.has(it.nodeId)}
              onValueChange={(v) => toggle(it.nodeId, v)}
            >
              <Text>
                {it.oldName} → <b>{it.newName}</b>
              </Text>
            </Checkbox>
          </div>
        ))}
      </div>
      <VerticalSpace space="small" />
      <BrandButton
        fullWidth
        onClick={handleApply}
        disabled={props.isBusy || checked.size === 0}
      >
        선택한 {checked.size}개 적용
      </BrandButton>
      {lastApply && (
        <Fragment>
          <VerticalSpace space="extraSmall" />
          <Text>
            {lastApply.applied}개 적용 완료
            {lastApply.failed > 0 ? ` (${lastApply.failed}개 실패)` : ''}
          </Text>
        </Fragment>
      )}
    </Fragment>
  )
}

function Plugin() {
  const [tab, setTab] = useState<'run' | 'ai' | 'telemetry' | 'rules'>('run')

  const [busyState, setBusyState] = useState<BusyState | null>(null)
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null)
  const [classifyResult, setClassifyResult] = useState<ClassifyResult | null>(null)
  const [structureResult, setStructureResult] = useState<StructureClassifyResult | null>(null)
  const [cacheCleared, setCacheCleared] = useState<{ cleared: number } | null>(null)

  const [executed, setExecuted] = useState<Record<string, boolean>>({})
  const markExecuted = (key: string) =>
    setExecuted((prev) => ({ ...prev, [key]: true }))

  // "정리 시작" 1버튼이 ANALYZE → CLASSIFY → CLASSIFY_STRUCTURE를 순차 호출.
  // 각 단계의 *_RESULT 핸들러가 ref 값을 보고 다음 단계로 chain.
  const runPhaseRef = useRef<'idle' | 'analyzing' | 'classifying' | 'structuring' | 'done'>(
    'idle',
  )

  const [telemetryEndpoint, setTelemetryEndpoint] = useState<string>(DEFAULT_TELEMETRY_ENDPOINT)
  // 신규 사용자 기본 ON. 첫 emit('TELEMETRY_LOAD') 응답으로 저장된 값 반영.
  const [telemetryEnabled, setTelemetryEnabled] = useState<boolean>(true)
  const [telemetrySaved, setTelemetrySaved] = useState<boolean>(false)

  const [aiEndpoint, setAiEndpoint] = useState<string>(DEFAULT_AI_ENDPOINT)
  const [aiModel, setAiModel] = useState<string>('')
  const [aiModels, setAiModels] = useState<string[]>([])
  const [aiSaved, setAiSaved] = useState<boolean>(false)
  const [aiFetchError, setAiFetchError] = useState<string | null>(null)

  const [groundRules, setGroundRules] = useState<string>('')
  const [groundRulesSaved, setGroundRulesSaved] = useState<boolean>(false)

  useEffect(() => {
    on('BUSY', (r: BusyState) => setBusyState(r))
    on('READY', () => setBusyState(null))
    on('ANALYZE_RESULT', (r: AnalyzeResult) => {
      setAnalysis(r)
      if (runPhaseRef.current === 'analyzing') {
        runPhaseRef.current = 'classifying'
        emit('CLASSIFY')
      }
    })
    on('CLASSIFY_RESULT', (r: ClassifyResult) => {
      setClassifyResult(r)
      if (runPhaseRef.current === 'classifying') {
        runPhaseRef.current = 'structuring'
        emit('CLASSIFY_STRUCTURE')
      }
    })
    on('CLASSIFY_STRUCTURE_RESULT', (r: StructureClassifyResult) => {
      setStructureResult(r)
      if (runPhaseRef.current === 'structuring') {
        runPhaseRef.current = 'done'
      }
    })
    on('CACHE_CLEARED', (r: { cleared: number }) => setCacheCleared(r))
    on('TELEMETRY_SETTINGS', (r: TelemetrySettings) => {
      setTelemetryEndpoint(r.endpoint ?? DEFAULT_TELEMETRY_ENDPOINT)
      setTelemetryEnabled(r.enabled)
    })
    on('AI_SETTINGS', (r: AiSettings) => {
      setAiEndpoint(r.endpoint || DEFAULT_AI_ENDPOINT)
      setAiModel(r.model)
      setAiSaved(false)
    })
    on('MODELS_LIST', (r: ModelsList) => {
      setAiModels(r.models)
      setAiFetchError(r.error)
    })
    on('GROUND_RULES', (r: GroundRules) => {
      setGroundRules(r.text)
      setGroundRulesSaved(false)
    })
    emit('TELEMETRY_LOAD')
    emit('AI_SETTINGS_LOAD')
    emit('GROUND_RULES_LOAD')
  }, [])

  const handleRunAll = useCallback(() => {
    setAnalysis(null)
    setClassifyResult(null)
    setStructureResult(null)
    runPhaseRef.current = 'analyzing'
    emit('ANALYZE')
    markExecuted('runAll')
  }, [])
  const handleClose = useCallback(() => emit('CLOSE'), [])

  const handleClearCache = useCallback(() => {
    setCacheCleared(null)
    emit('CLEAR_CACHE')
  }, [])
  const handleTelemetrySave = useCallback(() => {
    setTelemetrySaved(false)
    emit('TELEMETRY_SAVE', {
      endpoint: telemetryEndpoint.trim() || null,
      enabled: telemetryEnabled,
    })
    setTelemetrySaved(true)
  }, [telemetryEndpoint, telemetryEnabled])
  const handleTelemetryToggle = useCallback(
    (v: boolean) => {
      setTelemetryEnabled(v)
      emit('TELEMETRY_SAVE', {
        endpoint: telemetryEndpoint.trim() || null,
        enabled: v,
      })
      setTelemetrySaved(true)
    },
    [telemetryEndpoint],
  )
  const handleAiSave = useCallback(() => {
    setAiSaved(false)
    emit('AI_SETTINGS_SAVE', { endpoint: aiEndpoint.trim(), model: aiModel.trim() })
    setAiSaved(true)
  }, [aiEndpoint, aiModel])
  const handleFetchModels = useCallback(() => {
    setAiFetchError(null)
    emit('FETCH_MODELS')
  }, [])
  const handleGroundRulesSave = useCallback(() => {
    setGroundRulesSaved(false)
    emit('GROUND_RULES_SAVE', { text: groundRules })
    setGroundRulesSaved(true)
  }, [groundRules])

  const handleGroundRulesUpload = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.md,.txt,text/markdown,text/plain'
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = () => {
        setGroundRules(String(reader.result ?? ''))
      }
      reader.readAsText(file, 'utf-8')
    }
    input.click()
  }, [])

  const isBusy = busyState !== null
  const statusLabel = isBusy ? busyState!.label : '버튼을 눌러 시작하세요'

  const breakdown = analysis
    ? Object.entries(analysis.byRule)
        .map(([r, c]) => `${RULE_LABEL[r] ?? r} ${c}개`)
        .join(', ') || '검사한 결과 깨끗해요'
    : null

  return (
    <Fragment>
      <style>{THEME_CSS}</style>

      {/* 상단: 현재 상태 + 탭 (sticky) */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 20,
          background: 'var(--figma-color-bg)',
          borderBottom: `1px solid ${SOFT_BORDER}`,
          padding: '12px 16px 0 16px',
        }}
      >
        <div
          style={{
            padding: '12px 14px',
            background: isBusy ? BRAND_BG_TINT : BG_STATUS,
            border: `1px solid ${isBusy ? BRAND_PRIMARY : SOFT_BORDER}`,
            borderRadius: '10px',
            marginBottom: '10px',
          }}
        >
          <div
            style={{
              fontSize: '10px',
              letterSpacing: '0.7px',
              color: TEXT_DIMMED,
              fontWeight: 700,
              marginBottom: '5px',
            }}
          >
            현재 상태
          </div>
          <div
            style={{
              fontSize: '14px',
              fontWeight: 700,
              color: isBusy ? BRAND_PRIMARY : 'var(--figma-color-text)',
              lineHeight: 1.3,
            }}
          >
            {isBusy ? '작업 중' : '대기'} — {statusLabel}
          </div>
        </div>

        <div style={{ display: 'flex' }}>
          {(['run', 'ai', 'telemetry', 'rules'] as const).map((t) => {
            const active = tab === t
            const label =
              t === 'run'
                ? '정리'
                : t === 'ai'
                ? 'AI'
                : t === 'telemetry'
                ? '사용 기록'
                : '규칙'
            return (
              <div
                key={t}
                onClick={() => setTab(t)}
                style={{
                  flex: 1,
                  textAlign: 'center',
                  padding: '12px 6px',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: active ? 700 : 500,
                  color: active ? BRAND_PRIMARY : TEXT_DIMMED,
                  borderBottom: active
                    ? `3px solid ${BRAND_PRIMARY}`
                    : '3px solid transparent',
                  marginBottom: '-1px',
                  background: active ? BRAND_BG_TINT : 'transparent',
                  transition: 'all 0.15s',
                  userSelect: 'none',
                }}
              >
                {label}
              </div>
            )
          })}
        </div>
      </div>

      <Container space="medium">
        {tab === 'run' && (
          <Fragment>
            <StepCard
              num={1}
              title="정리 시작"
              hint="프레임·이미지·아이콘까지 정리하려면 Figma에서 먼저 선택해 주세요. 선택 없이도 텍스트는 정리됩니다."
            >
              <BrandButton
                fullWidth
                onClick={handleRunAll}
                disabled={isBusy}
                secondary={executed.runAll}
              >
                {executed.runAll ? '다시 정리' : '정리 시작'}
              </BrandButton>

              {analysis && (
                <Fragment>
                  <VerticalSpace space="extraSmall" />
                  <Text>
                    '{analysis.pageName}' 페이지에서 {analysis.total}개 발견 ({breakdown})
                  </Text>
                </Fragment>
              )}

              {analysis && analysis.autoItems.length > 0 && (
                <Fragment>
                  <VerticalSpace space="small" />
                  <ChangeListSection
                    title="자동으로 고칠 수 있는 항목"
                    emptyHint="자동으로 고칠 항목이 없어요."
                    items={analysis.autoItems}
                    isBusy={isBusy}
                  />
                </Fragment>
              )}

              {classifyResult && classifyResult.items.length > 0 && (
                <Fragment>
                  <VerticalSpace space="small" />
                  <ChangeListSection
                    title="글자 정리"
                    emptyHint="정리할 글자가 없어요."
                    items={classifyResult.items}
                    isBusy={isBusy}
                  />
                </Fragment>
              )}

              {structureResult && (
                <Fragment>
                  <VerticalSpace space="small" />
                  {structureResult.total > 0 ? (
                    <ChangeListSection
                      title="프레임·요소 정리 (이미지·아이콘 포함)"
                      emptyHint="정리할 프레임·요소가 없어요."
                      items={structureResult.items}
                      isBusy={isBusy}
                    />
                  ) : (
                    <Text>
                      프레임·이미지·아이콘도 정리하려면 Figma에서 먼저 선택한 뒤 다시 실행해 주세요.
                    </Text>
                  )}
                </Fragment>
              )}
            </StepCard>

            {/*
              레이어 트리 추출 — UI 숨김. 기능은 main.ts의 EXTRACT_TREE 핸들러로 보존됨.
              향후 노출할 때 아래 JSX를 활성화 + state/handler 복원:

                <StepCard num={4} title="레이어 트리 추출 (디버그)">
                  <BrandButton fullWidth onClick={handleExtract} disabled={isBusy} secondary>
                    {executed.extract ? '다시 실행' : '실행하기'}
                  </BrandButton>
                  ...
                </StepCard>
            */}
          </Fragment>
        )}

        {tab === 'ai' && (
          <StepCard num={1} title="AI 서버">
            <Text>서버 주소</Text>
            <VerticalSpace space="extraSmall" />
            <Textbox
              value={aiEndpoint}
              onValueInput={setAiEndpoint}
              placeholder={DEFAULT_AI_ENDPOINT}
            />
            <VerticalSpace space="small" />
            <BrandButton fullWidth onClick={handleFetchModels} secondary disabled={isBusy}>
              사용 가능한 모델 불러오기
            </BrandButton>
            {aiFetchError && (
              <Fragment>
                <VerticalSpace space="extraSmall" />
                <Text>AI 서버에 연결할 수 없어요. 서버 주소를 확인해 주세요.</Text>
              </Fragment>
            )}
            <VerticalSpace space="small" />
            <Text>모델</Text>
            <VerticalSpace space="extraSmall" />
            {aiModels.length > 0 ? (
              <Dropdown
                value={aiModels.includes(aiModel) ? aiModel : null}
                options={aiModels.map((m) => ({ value: m }))}
                onValueChange={(v) => setAiModel(v ?? '')}
              />
            ) : (
              <Textbox
                value={aiModel}
                onValueInput={setAiModel}
                placeholder="exaone3.5:7.8b"
              />
            )}
            <VerticalSpace space="small" />
            <BrandButton fullWidth onClick={handleAiSave} disabled={isBusy}>
              저장
            </BrandButton>
            {aiSaved && (
              <Fragment>
                <VerticalSpace space="extraSmall" />
                <Text>저장 완료</Text>
              </Fragment>
            )}

            <VerticalSpace space="medium" />
            <div
              style={{
                borderTop: `1px solid ${SOFT_BORDER}`,
                paddingTop: '12px',
              }}
            >
              <Text>
                <b>임시 저장된 결과</b>
              </Text>
              <VerticalSpace space="extraSmall" />
              <Text>이전에 처리한 결과를 기억해서 다시 검사할 때 빠르게 사용해요.</Text>
              <VerticalSpace space="small" />
              <BrandButton fullWidth onClick={handleClearCache} secondary disabled={isBusy}>
                저장된 결과 비우기
              </BrandButton>
              {cacheCleared && (
                <Fragment>
                  <VerticalSpace space="extraSmall" />
                  <Text>{cacheCleared.cleared}개 항목을 비웠어요.</Text>
                </Fragment>
              )}
            </div>
          </StepCard>
        )}

        {tab === 'telemetry' && (
          <StepCard num={1} title="사용 기록">
            <Text>이 플러그인의 사용 기록을 사내 서버에 보냅니다.</Text>
            <VerticalSpace space="small" />
            <Text>서버 주소</Text>
            <VerticalSpace space="extraSmall" />
            <Textbox
              value={telemetryEndpoint}
              onValueInput={setTelemetryEndpoint}
              placeholder={DEFAULT_TELEMETRY_ENDPOINT}
            />
            <VerticalSpace space="small" />
            <Checkbox value={telemetryEnabled} onValueChange={handleTelemetryToggle}>
              <Text>사용 기록 보내기 (체크하면 바로 저장)</Text>
            </Checkbox>
            <VerticalSpace space="small" />
            <BrandButton fullWidth onClick={handleTelemetrySave} secondary disabled={isBusy}>
              주소 저장
            </BrandButton>
            {telemetrySaved && (
              <Fragment>
                <VerticalSpace space="extraSmall" />
                <Text>저장 완료</Text>
              </Fragment>
            )}
          </StepCard>
        )}

        {tab === 'rules' && (
          <StepCard num={1} title="이름 규칙">
            <Text>
              비워두면 기본 규칙이 사용됩니다. 지금은 저장만 되고, 자동 적용은 다음 업데이트에서
              추가될 예정이에요.
            </Text>
            <VerticalSpace space="small" />
            <BrandButton fullWidth onClick={handleGroundRulesUpload} secondary disabled={isBusy}>
              파일 불러오기 (.md)
            </BrandButton>
            <VerticalSpace space="small" />
            <TextboxMultiline
              value={groundRules}
              onValueInput={setGroundRules}
              placeholder="규칙 내용을 붙여넣거나 위에서 파일을 불러오세요"
              rows={12}
            />
            <VerticalSpace space="small" />
            <BrandButton fullWidth onClick={handleGroundRulesSave} disabled={isBusy}>
              저장
            </BrandButton>
            {groundRulesSaved && (
              <Fragment>
                <VerticalSpace space="extraSmall" />
                <Text>저장 완료 ({groundRules.length}자)</Text>
              </Fragment>
            )}
          </StepCard>
        )}

        <VerticalSpace space="medium" />
        <div style={{ height: '64px' }} />
      </Container>

      {/* 하단 닫기 — 항상 viewport 하단에 고정 */}
      <div
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 20,
          background: 'var(--figma-color-bg)',
          borderTop: `1px solid ${SOFT_BORDER}`,
          padding: '10px 16px',
        }}
      >
        <BrandButton fullWidth onClick={handleClose} secondary>
          닫기
        </BrandButton>
      </div>
    </Fragment>
  )
}

export default render(Plugin)
