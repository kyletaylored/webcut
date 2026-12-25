import { Alert, Button, Group, Modal, Stack, Table, Text } from '@mantine/core'
import { IconAlertTriangle, IconDownload, IconPlugConnected, IconSend } from '@tabler/icons-react'
import { downloadHpgl } from '../app/files'
import { serial, useSerial } from '../app/serial'
import { studio, transmitSeconds, useJob, useProfile, useProject, useStudio } from '../app/store'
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

function SendCut() {
  const { recipe } = useProject()
  const { output, report } = useJob()
  const profile = useProfile()
  const settings = useStudio((s) => s.settings)
  const support = useSerial((s) => s.support)
  const status = useSerial((s) => s.status)
  const { chunkSizeBytes, interChunkDelayMs, baudRate, flowControl } = settings
  const bounds = report.toolpathBounds
  const errors = report.diagnostics.filter((d) => d.severity === 'error').length
  const warnings = report.diagnostics.length - errors

  const rows: [string, string][] = [
    ['Paths', formatCount(output?.pathCount ?? 0)],
    ['Size', bounds ? formatSize(bounds) : 'None'],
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
          cutter still finishes moves it has already received.
        </Text>
      )}
      <Group justify="flex-end">
        {support !== 'supported' ? (
          <Button
            leftSection={<IconDownload size={16} />}
            disabled={!output || output.pathCount === 0}
            onClick={() => {
              downloadHpgl()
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
            {status === 'connected' ? (
              <Button
                leftSection={<IconSend size={16} />}
                disabled={errors > 0 || !output}
                onClick={() => {
                  if (!output) return
                  void serial.send(recipe.name, output.hpgl, { chunkSizeBytes, interChunkDelayMs })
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
