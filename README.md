# Orca Usage Status Bar (Codex · Claude · AGY)

Orca 하단 상태바에 **Codex · Claude · Antigravity (`agy`)** 의 남은 사용 한도(%)를 한눈에 표시하고, 데스크톱 **카드 대시보드 패널**과 **모바일 웹 카드 뷰**를 함께 제공하는 Orca 플러그인입니다.

An Orca plugin that displays remaining **Codex**, **Claude**, and **Antigravity (`agy`)** quota percentages in Orca's bottom status bar, desktop card dashboard panel, and a responsive mobile web card view.

## Features

- **남은 한도(%) 상태바 표시**: `Codex 5h 51% · W 71%`, `Claude 5h 80% · W 92%`, `AGY 5h 69% · W 91%`
- **3개 통합 호버 툴팁**: 상태바의 `Codex` / `Claude` / `AGY` 어느 항목에 마우스를 올려도 3개 모델의 남은 한도 요약을 한 번에 확인할 수 있습니다.
- **클릭 시 카드 대시보드 열기**: 상태바 항목을 클릭하면 우측 사이드바에 **AGY · Codex · Claude 카드 3장**(프로그레스 바, 남은 %, 리셋 시간, 수동 새로고침 버튼)이 열립니다.
- **모바일 웹 카드 뷰 (`:47832`)**: Orca 모바일에서는 플러그인 패널이 표시되지 않는 한계를 보완하기 위해 가벼운 내장 HTTP 카드 대시보드를 함께 띄웁니다. 같은 Wi-Fi, Tailscale, 또는 Orca 모바일 포트 포워딩으로 폰 브라우저에서 바로 확인할 수 있으며, 접속 URL은 데스크톱 카드 패널 하단에 자동 표시됩니다.
- **3분 자동 폴링 + 자동 색상 강조**: 남은 한도가 `25%` 이하이면 `warning`, `10%` 이하이면 `danger` 색상으로 표시됩니다.
- **AGY 다중 모델 그룹 지원**: Gemini 모델 그룹과 Claude & GPT 모델 그룹을 카드와 상태바에 모두 반영합니다.

## Requirements

- [Orca](https://stably.ai) `>= 1.4.248`
- [Antigravity CLI (`agy`)](https://antigravity.google) (AGY 한도 조회용)

## Installation

Orca CLI에서 GitHub 저장소로 바로 설치할 수 있습니다:

```bash
orca plugin install jajaspider/orca-usage-statusbar
```

`trusted-worker` 플러그인이므로 최초 실행 시 출력되는 `--approve <fingerprint>` 옵션을 붙여 승인해 주세요:

```bash
orca plugin install jajaspider/orca-usage-statusbar --approve <fingerprint>
```

로컬 폴더에서 설치하는 경우:

```bash
orca plugin install /path/to/orca-usage-statusbar --approve <fingerprint>
```

## Mobile Web Card View

플러그인이 실행되면 기본적으로 `0.0.0.0:47832` 에서 모바일 최적화 카드 페이지를 제공합니다 (포트 충돌 시 자동으로 다음 포트 선택).

- **접속 주소 확인**: Orca 데스크톱의 `Usage Limits` 카드 패널 하단 **모바일 웹 카드 뷰** 카드에서 Local / Tailscale / LAN 주소를 바로 확인할 수 있습니다.
- **엔드포인트**:
  - `GET /`: 모바일 반응형 카드 대시보드 (다크/라이트 자동 대응, 30초 자동 동기화, 새로고침 버튼)
  - `GET /api/usage`: 최신 한도 JSON 스냅샷
  - `POST /api/refresh`: 수동 새로고침 (5초 쿨다운 적용)
- **환경변수 커스터마이징**: `ORCA_USAGE_WEB_HOST` (예: `127.0.0.1` 로 로컬 전용 제한), `ORCA_USAGE_WEB_PORT` (기본 `47832`)

## How It Works

- **Antigravity (`agy`)**: `agy -p /usage --output-format json --print-timeout 20s` 를 실행해 모델 그룹별 `remaining_fraction` 과 `reset_time` 을 파싱합니다.
- **Codex / Claude**: `orca account list --json` 의 `rateLimits` 에서 `usedPercent` 를 읽어 남은 한도(`100 - usedPercent`)로 변환합니다.
- **Codex 401 자동 복구 (Fallback)**: 시스템 기본 Codex 계정의 Orca 조회가 `401 Unauthorized` 등으로 실패하면 로컬 `codex app-server --stdio` (`account/rateLimits/read`)로 자동 폴백하여 토큰 갱신 및 실시간 한도를 복구합니다. 리프레시 토큰 자체가 만료된 경우에는 카드에 `인증 만료` 상태와 재로그인 안내(`codex logout && codex login`)를 표시합니다.

## Development

```bash
orca plugin types .
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .
```

## License

[MIT](./LICENSE)
