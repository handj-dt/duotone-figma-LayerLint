// 이 파일은 GitHub에 commit되는 템플릿입니다.
// 처음 clone한 후 다음과 같이 복사해 본인 환경 값으로 수정하세요:
//
//   cp src/local-config.example.ts src/local-config.ts
//
// 실제 사내 NAS / AI 서버 주소는 local-config.ts에만 두고
// .gitignore가 외부 노출을 막습니다.
//
// plugin 첫 실행 시 이 값이 endpoint 입력란의 placeholder/기본값으로 표시되며,
// 사용자가 UI에서 변경한 값은 figma.clientStorage에 저장됩니다.

export const DEFAULT_AI_ENDPOINT = 'http://localhost:11434'
export const DEFAULT_TELEMETRY_ENDPOINT = ''
