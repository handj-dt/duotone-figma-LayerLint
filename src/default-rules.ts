// 그라운드룰 §4 Naming_Rules 부분 — 사용자가 별도 입력 없으면 default로 사용.
// 룰 엔진 자동 반영은 추후 단계.

export const DEFAULT_GROUND_RULES = `### 4) Naming_Rules

- 레이어 및 컴포넌트는 소문자로 작성합니다
    - 언더바(_): 여러 단어를 조합할 때 단어 사이의 구분자로 활용(위계)
        - e.g. header_area, body_area
    - 하이픈(-): 컴포넌트 혹은 관련 요소들을 그룹화할 때 활용
        - e.g. search-field, body-text

---

- 고객사 송부 네이밍은 하기와 같이 작성합니다
    - [Duotone] 작업 이름_날짜_버전

---

- **텍스트 레이어**
    - **headline-text**: 한 섹션의 대제목 (e.g. KV Title, Section Title)
    - **title-text**: 콘텐츠의 제목 (e.g. Card Title, Text Title)
    - **sub-text**: title 하위의 부가 설명 (e.g. Date, Place, Price)
    - **body-text**: title 또는 sub text 하위의 서술 (e.g. Description, Explanation)
    - **caption-text**: body 하위의 부가 설명 (e.g. Disclaimer, Policy)
    - **eyebrow-text**: title, headline 상단의 설명 (e.g. Sub text)
    - **label-text**: Clickable한 텍스트 (e.g. Menu, CTA, Chips)

---

- **구조적 레이어 위계 정의**
    - **aaa_asset**:
        - 가장 기본적인 요소로, 이미지나 비디오 같은 요소들을 나타냅니다
    - **text_group**:
        - 구성 요소: 여러 텍스트 요소(예: headline + body, body + caption)가 모여 하나의 그룹을 형성합니다
        - 특징: 동일한 위계 내에서 텍스트들로만 이루어진 그룹입니다
        - 용도: 주로 설명, 제목, 서브 텍스트 등의 텍스트 정보들을 묶을 때 사용됩니다
    - **aaa_list**:
        - 구성 요소: 동일한 형식의 요소들이 반복적으로 나열된 구조입니다
        - 특징: 여러 text_group 또는 다른 개별 요소들이 반복적으로 배열된 그룹입니다
        - 용도: 가격, 날짜, 장소 등의 리스트를 구성할 때 사용됩니다
    - **aaa_area**:
        - 구성 요소: text_group, aaa_list, aaa_asset 등이 조합되어 하나의 영역을 형성합니다
        - 특징: 다양한 요소들이 결합되어 하나의 시각적/기능적 그룹을 이룹니다
        - 용도: CTA (Call To Action)와 같이 여러 구성 요소가 함께 동작해야 하는 영역에서 사용됩니다
    - **aaa_container**:
        - 구성 요소: 하나 이상의 aaa_area 또는 text_group과 같은 하위 그룹들을 포함합니다
        - 특징: 더 넓은 영역을 확보하고, 단일 요소나 그룹을 감싸는 용도로 사용됩니다
        - 용도: 정책 정보나 경고 메시지처럼 명확하게 구분해야 하는 영역에서 사용됩니다
    - **aaa_section**:
        - 구성 요소: 하나 이상의 aaa_container 또는 aaa_area로 구성된 큰 구조입니다
        - 특징: 페이지나 화면의 주요 섹션을 나타냅니다
        - 용도: 페이지의 주요 섹션 또는 모듈을 나타내며, 화면 상에서 시각적 혹은 기능적 구분이 필요한 경우 사용됩니다
        - 최상위 레벨: 모든 요소를 감싸는 최상위 그룹입니다

### 위계 예시

- aaa_section
    - aaa_container
        - aaa_area (내부에 text_group 포함 가능)
        - aaa_list
    - aaa_container
        - aaa_area
            - text_group
            - aaa_asset
`
