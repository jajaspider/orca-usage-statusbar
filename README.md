# Orca Usage Status Bar (Codex · Claude · AGY)

Orca 하단 상태바에 **Codex · Claude · Antigravity (`agy`)** 의 남은 사용 한도(%)를 한눈에 표시하고, 클릭 시 **카드 대시보드 패널**로 상세 현황을 보여주는 Orca 플러그인입니다.

An Orca plugin that displays remaining **Codex**, **Claude**, and **Antigravity (`agy`)** quota percentages in Orca's bottom status bar, with a unified hover summary and a click-to-open card dashboard panel.

## Features

- **남은 한도(%) 상태바 표시**: `Codex 5h 51% · W 71%`, `Claude 5h 80% · W 92%`, `AGY 5h 69% · W 91%`
- **3개 통합 호버 툴팁**: 상태바의 `Codex` / `Claude` / `AGY` 어느 항목에 마우스를 올려도 3개 모델의 남은 한도 요약을 한 번에 확인할 수 있습니다.
- **클릭 시 카드 대시보드 열기**: 상태바 항목을 클릭하면 우측 사이드바에 **AGY · Codex · Claude 카드 3장**(프로그레스 바, 남은 %, 리셋 시간, 수동 새로고침 버튼)이 열립니다.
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

## How It Works

- **Antigravity (`agy`)**: `agy -p /usage --output-format json --print-timeout 20s` 를 실행해 모델 그룹별 `remaining_fraction` 과 `reset_time` 을 파싱합니다.
- **Codex / Claude**: `orca account list --json` 의 `rateLimits` 에서 `usedPercent` 를 읽어 남은 한도(`100 - usedPercent`)로 변환합니다.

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
