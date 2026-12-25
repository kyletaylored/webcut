import { Alert, Button, Group, Modal, Stack, Table, Text } from '@mantine/core'
import { IconAlertTriangle, IconInfoCircle, IconPlugConnected } from '@tabler/icons-react'
import { serial, useSerial } from '../app/serial'
import { selectProfile, studio, useStudio } from '../app/store'
import type { SerialSupport } from '../drivers/webSerial'

const closeDialog = () => studio.set({ dialog: null })

/** Asks the browser for a port, with the current machine settings. */
export function connectCutter(): Promise<boolean> {
  const { history, settings } = studio.get()
  const { baudRate, flowControl } = settings
  return serial.connect({ ...selectProfile(history.present).serial, baudRate, flowControl })
}

export function CapabilityNotice({ support }: { support: SerialSupport }) {
  if (support === 'supported') return null
  const insecure = support === 'insecure'
  return (
    <Alert
      color="orange"
      variant="light"
      icon={<IconInfoCircle />}
      title={insecure ? 'A secure page is needed' : 'This browser cannot reach a cutter'}
    >
      <Text size="sm">
        {insecure
          ? 'Browsers only allow serial connections on secure pages. Open this address with https:// to connect a cutter.'
          : 'It does not support Web Serial. Open webcut in a desktop browser that does to connect a cutter.'}{' '}
        Editing, simulation and .hpgl export all still work here.
      </Text>
    </Alert>
  )
}

export function SerialError() {
  const error = useSerial((s) => s.error)
  if (!error) return null
  return (
    <Alert color="red" variant="light" icon={<IconAlertTriangle />}>
      {error}
    </Alert>
  )
}

export function SerialConnectDialog() {
  const opened = useStudio((s) => s.dialog === 'connect')
  const settings = useStudio((s) => s.settings)
  const support = useSerial((s) => s.support)
  const status = useSerial((s) => s.status)
  const rows: [string, string][] = [
    ['Baud rate', String(settings.baudRate)],
    ['Flow control', settings.flowControl === 'hardware' ? 'Hardware' : 'None'],
    ['Pacing', `${settings.chunkSizeBytes} B / ${settings.interChunkDelayMs} ms`],
  ]
  return (
    <Modal opened={opened} onClose={closeDialog} title="Connect cutter" centered>
      <Stack>
        <CapabilityNotice support={support} />
        <SerialError />
        {support === 'supported' && (
          <Text size="sm">
            {status === 'connected'
              ? 'The cutter is connected.'
              : 'Plug in the cutter and switch it on, then choose its port from the list your browser shows.'}
          </Text>
        )}
        <Table variant="vertical" withTableBorder fz="sm">
          <Table.Tbody>
            {rows.map(([label, value]) => (
              <Table.Tr key={label}>
                <Table.Th w={140} fw={500}>
                  {label}
                </Table.Th>
                <Table.Td className="mono">{value}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Group justify="space-between">
          <Button
            variant="subtle"
            size="compact-sm"
            onClick={() => studio.set({ dialog: null, inspectorOpen: true, inspectorTab: 'job' })}
          >
            Change settings
          </Button>
          {status === 'connected' ? (
            <Button onClick={closeDialog}>Done</Button>
          ) : (
            <Button
              leftSection={<IconPlugConnected size={16} />}
              disabled={support !== 'supported'}
              loading={status === 'connecting'}
              onClick={async () => {
                if (await connectCutter()) closeDialog()
              }}
            >
              Choose port
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  )
}
