import { Container, Group, Stack, Table, Text, Title } from '@mantine/core'
import { IconCut } from '@tabler/icons-react'
import { defaultProfile as profile } from '../drivers/profiles'

const rows: [string, string][] = [
  ['Cutting width', `${profile.media.cuttingWidthMm} mm`],
  ['Baud rate', String(profile.serial.baudRate)],
  ['Flow control', profile.serial.flowControl],
  [
    'Pacing',
    `${profile.streaming.chunkSizeBytes} bytes every ${profile.streaming.interChunkDelayMs} ms`,
  ],
  ['Blade offset', `${profile.blade.offsetMm} mm`],
]

/** Placeholder page until the studio shell arrives in M2. */
export function App() {
  return (
    <Container size="sm" py="xl">
      <Stack gap="lg">
        <Group gap="sm">
          <IconCut aria-hidden />
          <Title order={1}>webcut</Title>
        </Group>
        <Text>
          The cutting engine is in place. Importing artwork and sending jobs to a cutter are not
          available on this page yet.
        </Text>
        <Table variant="vertical" withTableBorder>
          <Table.Caption>{profile.name}</Table.Caption>
          <Table.Tbody>
            {rows.map(([label, value]) => (
              <Table.Tr key={label}>
                <Table.Th w={180}>{label}</Table.Th>
                <Table.Td>{value}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Stack>
    </Container>
  )
}
