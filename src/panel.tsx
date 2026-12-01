import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Heading,
  plugin,
  Progress,
  read,
  Row,
  Separator,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { ProviderSnapshot, UsageMeter, UsageSnapshot } from './usage'
import './protocol'

const snapshotAtom = atom<UsageSnapshot | null>(null)
const refreshingAtom = atom<boolean>(false)
const errorAtom = atom<string | null>(null)

async function requestRefresh(): Promise<void> {
  if (read(refreshingAtom)) return
  set(refreshingAtom, true)
  set(errorAtom, null)
  try {
    const res = await plugin.request('usage.refresh')
    set(snapshotAtom, res.snapshot)
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err))
  } finally {
    set(refreshingAtom, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('usage.updated', (payload) => {
      set(snapshotAtom, payload.snapshot)
      set(errorAtom, null)
    })
  )

  void plugin
    .request('usage.get')
    .then((res) => {
      set(snapshotAtom, res.snapshot)
    })
    .catch((err) => {
      set(errorAtom, err instanceof Error ? err.message : String(err))
    })
}

function MeterRow(props: { meter: UsageMeter }) {
  const { meter } = props
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Text size="xs" weight="medium">
          {meter.label}
        </Text>
        <Row gap="xs" align="center">
          {meter.resetText ? (
            <Text size="xs" muted>
              리셋 {meter.resetText}
            </Text>
          ) : null}
          <Badge tone={meter.tone}>{`${meter.remainingPercent}%`}</Badge>
        </Row>
      </Row>
      <Progress label={meter.label} labelHidden value={meter.remainingPercent} />
    </Stack>
  )
}

function ProviderCard(props: { provider: ProviderSnapshot }) {
  const { provider } = props
  const statusLabel =
    provider.status === 'ok'
      ? provider.planType
        ? provider.planType.toUpperCase()
        : '연결됨'
      : provider.status === 'error'
        ? '조회 오류'
        : '미연결'
  const statusTone =
    provider.status === 'ok'
      ? provider.tone === 'neutral'
        ? 'success'
        : provider.tone
      : provider.status === 'error'
        ? 'warning'
        : 'neutral'

  return (
    <Card title={provider.name}>
      <Stack gap="sm">
        <Row justify="between" align="center">
          <Text size="xs" muted>
            남은 한도 기준
          </Text>
          <Badge tone={statusTone}>{statusLabel}</Badge>
        </Row>

        {provider.status !== 'ok' ? (
          <Callout tone={provider.status === 'error' ? 'warning' : 'neutral'}>
            <Text size="xs">{provider.error || '사용 한도를 불러올 수 없습니다.'}</Text>
          </Callout>
        ) : provider.groups && provider.groups.length > 0 ? (
          <Stack gap="sm">
            {provider.groups.map((group, idx) => (
              <Stack key={group.name} gap="xs">
                {idx > 0 ? <Separator /> : null}
                <Text size="xs" weight="semibold" muted>
                  {group.name}
                </Text>
                {group.meters.map((meter) => (
                  <MeterRow key={`${group.name}-${meter.label}`} meter={meter} />
                ))}
              </Stack>
            ))}
          </Stack>
        ) : (
          <Stack gap="xs">
            {provider.meters.map((meter) => (
              <MeterRow key={meter.label} meter={meter} />
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  )
}

export default function UsageDashboardPanel() {
  const snapshot = read(snapshotAtom)
  const refreshing = read(refreshingAtom)
  const err = read(errorAtom)

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Stack gap="none">
          <Heading level={2}>Usage Limits</Heading>
          <Text size="xs" muted>
            {snapshot ? `마지막 갱신 ${snapshot.updatedClock} · 3분마다 자동 갱신` : '한도 조회 중…'}
          </Text>
        </Stack>
        <Button
          size="xs"
          variant="outline"
          icon="refresh"
          disabled={refreshing}
          onPress={requestRefresh}
        >
          {refreshing ? '갱신 중…' : '새로고침'}
        </Button>
      </Row>

      {err ? (
        <Callout tone="warning" title="조회 오류">
          <Text size="xs">{err}</Text>
        </Callout>
      ) : null}

      {!snapshot ? (
        <Box padding="md" align="center" justify="center" border radius="md" background="card">
          <Row gap="xs" align="center">
            <Spinner label="사용 한도를 불러오는 중" />
            <Text size="xs" muted>
              Codex · Claude · AGY 한도를 불러오는 중…
            </Text>
          </Row>
        </Box>
      ) : (
        <Stack gap="sm">
          <ProviderCard provider={snapshot.agy} />
          <ProviderCard provider={snapshot.codex} />
          <ProviderCard provider={snapshot.claude} />
        </Stack>
      )}
    </Stack>
  )
}
