import { Alert, Button, Group, Modal, Select, Stack, Table, Text } from '@mantine/core'
import { IconAlertTriangle, IconBorderOuter, IconDownload, IconPlugConnected, IconSend } from '@tabler/icons-react'
import { useMemo, useState } from 'react'
import { downloadHpgl } from '../app/files'
import { serial, useSerial } from '../app/serial'
import { notify, studio, transmitSeconds, useJob, useProfile, useProject, useStudio } from '../app/store'
import { compileDryRun } from '../drivers/hpgl'
import { formatBytes, formatCount, formatDuration, formatSize, plural } from './format'
import { CapabilityNotice, connectCutter, SerialError } from './SerialConnectDialog'

const closeDialog = () => studio.set({ dialog: null })

export function SendCutDialog() {
  const opened = useStudio((s) => s.dialog === 'send')
  return (
    <Modal opened={opened} onClose={closeDialog} title="Send this cut?" centered>
      <SendCut />
    </Modal>
  )
}

/** The pass sent last, so the dialog can offer the one after it. */
let lastSent: { readonly project: string; readonly index: number; readonly done: boolean } | null = null

/** Moves on once a pass went out in full. A stopped one is offered again. */
function suggestedPass(project: string, count: number): number {
  if (!lastSent || lastSent.project !== project) return 0
  const next = lastSent.index + (lastSent.done ? 1 : 0)
  return next < count ? next : 0
}

const ALL_PASSES = 'all'

function SendCut() {
  const { recipe } = useProject()
  const { output: whole, passes, report, toolpath } = useJob()
  const split = passes.length > 1
  const [choice, setChoice] = useState(() => String(suggestedPass(recipe.name, passes.length)))
  const index = split && choice !== ALL_PASSES ? Number(choice) : null
  const pass = passes[split ? (index ?? -1) : 0] ?? null
  // A pass that no longer exists must not turn into the whole job.
  const output = index === null ? whole : (pass?.output ?? null)
  // Turning the material over needs a stop between passes.
  const mixed = new Set(passes.map(({ settings }) => settings.mirror)).size > 1
  const profile = useProfile()
  const settings = useStudio((s) => s.settings)
  const dryRun = useMemo(
    () => (report.hasErrors ? null : compileDryRun(toolpath, profile)),
    [report, toolpath, profile],
  )
  const support = useSerial((s) => s.support)
  const status = useSerial((s) => s.status)
  const { chunkSizeBytes, interChunkDelayMs, baudRate, flowControl } = settings
  const bounds = report.toolpathBounds
  const errors = report.diagnostics.filter((d) => d.severity === 'error').length
  const warnings = report.diagnostics.length - errors

  const rows: [string, string][] = [
    ['Paths', formatCount(output?.pathCount ?? 0)],
    [split ? 'Size of all passes' : 'Size', bounds ? formatSize(bounds) : 'None'],
    [
      'Furthest point',
      bounds ? `X ${bounds.maxX.toFixed(1)}, Y ${bounds.maxY.toFixed(1)} mm` : 'None',
    ],
    ['Pacing', `${chunkSizeBytes} B / ${interChunkDelayMs} ms`],
    [
      'Connection',
      `${baudRate} baud, ${flowControl === 'hardware' ? 'hardware flow control' : 'no flow control'}`,
    ],
    [
      'Data',
      output
        ? `${formatBytes(output.byteLength)}, about ${formatDuration(transmitSeconds(output.byteLength, profile, settings))}`
        : 'None',
    ],
  ]

  return (
    <Stack>
      <CapabilityNotice support={support} />
      <SerialError />
      {errors > 0 && (
        <Alert
          color="red"
          variant="light"
          icon={<IconAlertTriangle />}
          title={`${plural(errors, 'error')} to fix first`}
        >
          <Text size="sm">
            {report.diagnostics.find((d) => d.severity === 'error')?.message}{' '}
            {errors > 1 && 'See the Diagnostics tab for the rest.'}
          </Text>
        </Alert>
      )}
      {errors === 0 && warnings > 0 && (
        <Alert color="yellow" variant="light" icon={<IconAlertTriangle />}>
          {plural(warnings, 'warning')} in the Diagnostics tab.
        </Alert>
      )}
      {split && (
        <Select
          label="Pass to cut"
          description="Keep the origin where it is between passes, or they will not line up"
          allowDeselect={false}
          data={[
            ...passes.map(({ settings }, i) => ({
              value: String(i),
              label: `${i + 1} of ${passes.length}: ${settings.name}`,
            })),
            ...(mixed ? [] : [{ value: ALL_PASSES, label: 'All passes without stopping' }]),
          ]}
          value={choice}
          onChange={(value) => value && setChoice(value)}
        />
      )}
      {pass && (pass.settings.note !== '' || mixed) && (
        <Alert color="cyan" variant="light" title="Before this pass">
          {mixed && (
            <Text size="sm">
              {pass.settings.mirror
                ? 'This pass is mirrored, so it cuts from the back of the material.'
                : 'This pass is not mirrored, so it cuts from the front of the material.'}
            </Text>
          )}
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {pass.settings.note}
          </Text>
        </Alert>
      )}
      <Table variant="vertical" withTableBorder fz="sm">
        <Table.Tbody>
          {rows.map(([label, value]) => (
            <Table.Tr key={label}>
              <Table.Th w={130} fw={500}>
                {label}
              </Table.Th>
              <Table.Td className="mono" fz="xs">
                {value}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {status === 'connected' && (
        <Text size="sm" c="dimmed">
          Check that the material is loaded and the origin is set. Stop ends the transfer, but the
          cutter still finishes moves it has already received. A dry run goes once around the edge of
          the whole job with the blade up, then back to the origin. It is sent in an instant, so only
          the cutter's own controls can interrupt it.
        </Text>
      )}
      <Group justify="flex-end">
        {support !== 'supported' ? (
          <Button
            leftSection={<IconDownload size={16} />}
            disabled={!output || output.pathCount === 0}
            onClick={() => {
              downloadHpgl({ pass: index ?? undefined })
              closeDialog()
            }}
          >
            Export .hpgl
          </Button>
        ) : (
          <>
            <Button variant="default" onClick={closeDialog}>
              Cancel
            </Button>
            {status === 'connected' && (
              <Button
                variant="default"
                leftSection={<IconBorderOuter size={16} />}
                disabled={!dryRun}
                onClick={() => {
                  if (!dryRun) return
                  void serial.send(`dry run of ${recipe.name}`, dryRun, { chunkSizeBytes, interChunkDelayMs })
                  notify('info', 'Dry run sent', 'The blade should stay up. When the head is back at the origin, choose Send Cut again.')
                  closeDialog()
                }}
              >
                Dry run
              </Button>
            )}
            {status === 'connected' ? (
              <Button
                leftSection={<IconSend size={16} />}
                disabled={errors > 0 || !output || output.pathCount === 0}
                onClick={() => {
                  if (!output) return
                  const name = split && pass ? `${recipe.name}, ${pass.settings.name}` : recipe.name
                  const sent = { project: recipe.name, index: index ?? passes.length }
                  lastSent = { ...sent, done: false }
                  void serial.send(name, output.hpgl, { chunkSizeBytes, interChunkDelayMs }).then(() => {
                    // Read now, because a dry run may come next and is not a pass.
                    lastSent = { ...sent, done: serial.store.get().transmission?.phase === 'complete' }
                  })
                  closeDialog()
                }}
              >
                Start cutting
              </Button>
            ) : (
              <Button
                leftSection={<IconPlugConnected size={16} />}
                loading={status === 'connecting'}
                onClick={() => void connectCutter()}
              >
                Connect cutter
              </Button>
            )}
          </>
        )}
      </Group>
    </Stack>
  )
}
