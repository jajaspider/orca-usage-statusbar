# Orca Usage Status Bar (Codex · Claude · AGY)

Orca 하단 상태바에 **Codex · Claude · Antigravity (`agy`)** 의 남은 사용 한도(%)를 한눈에 표시하는 Orca 플러그인입니다.

An Orca plugin that displays remaining **Codex**, **Claude**, and **Antigravity (`agy`)** quota percentages side by side in Orca's bottom status bar.

## Features

- **남은 한도(%) 표시**: `Codex 5h 51% · W 71%`, `Claude 5h 80% · W 92%`, `AGY 5h 69% · W 91%`
- **상세 호버 툴팁**: 각 항목에 마우스를 올리면 모델 그룹별 5시간·주간 잔여 한도, 리셋 예정 시각, 마지막 갱신 시각을 확인할 수 있습니다.
- **클릭 즉시 새로고침 + 3분 자동 폴링**: 상태바 항목 중 아무 곳이나 클릭하면 즉시 최신 한도를 다시 조회합니다.
- **자동 색상 강조**: 남은 한도가 `25%` 이하이면 `warning`, `10%` 이하이면 `danger` 색상으로 표시됩니다.
- **AGY 다중 모델 그룹 지원**: Gemini 모델 그룹 외에 Claude/GPT 모델 그룹도 사용 중이면 상태바에 함께 표시합니다.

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
orca plugin dev watch .
```

## License

[MIT](./LICENSE)
