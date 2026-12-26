import { Button, CloseButton, Group, ScrollArea, Text } from '@mantine/core'
import { IconTerminal2 } from '@tabler/icons-react'
import { useEffect, useRef } from 'react'
import { useStore } from '../app/createStore'
import { guideUrl, versionLabel } from '../app/about'
import { useSerial } from '../app/serial'
import { cursor } from '../app/simulation'
import { studio, useJob, useStudio } from '../app/store'
import { formatBytes, formatCount, plural } from './format'

function CursorReadout() {
  const at = useStore(cursor, (s) => s.at)
  const show = (value: number | undefined) => (value === undefined ? '–' : value.toFixed(1)).padStart(7)
  return (
    <span style={{ whiteSpace: 'pre' }}>
      <span className="muted">X</span>
      {show(at?.x)} <span className="muted">Y</span>
      {show(at?.y)} <span className="muted">mm</span>
    </span>
  )
}

export function StatusBar() {
  const { output } = useJob()
  const settings = useStudio((s) => s.settings)
  const logOpen = useStudio((s) => s.logOpen)
  const transmission = useSerial((s) => s.transmission)
  const hasError = useSerial((s) => s.error !== null)
  return (
    <div className="statusbar mono">
      <CursorReadout />
      <span>{plural(output?.pathCount ?? 0, 'path')}</span>
      <span className="optional">{formatBytes(output?.byteLength ?? 0)} HPGL</span>
      <span className="optional">
        {settings.chunkSizeBytes}B / {settings.interChunkDelayMs}ms
      </span>
      <span style={{ marginLeft: 'auto' }}>
        <span className="muted">TX</span> {formatCount(transmission?.sentBytes ?? 0)}
        {transmission && ` / ${formatCount(transmission.totalBytes)}`} B
      </span>
      <Button
        size="compact-xs"
        variant={logOpen ? 'light' : 'subtle'}
        color={hasError ? 'red' : 'gray'}
        leftSection={<IconTerminal2 size={14} />}
        aria-expanded={logOpen}
        onClick={() => studio.set({ logOpen: !logOpen })}
      >
        Log
      </Button>
      <Button
        component="a"
        href={guideUrl}
        target="_blank"
        size="compact-xs"
        variant="subtle"
        color="gray"
        className="optional"
      >
        Guide
      </Button>
      <Button
        size="compact-xs"
        variant="subtle"
        color="gray"
        className="optional"
        aria-label={`About webcut ${versionLabel}`}
        onClick={() => studio.set({ dialog: 'about' })}
      >
        {versionLabel}
      </Button>
    </div>
  )
}

export function LogPanel() {
  const log = useSerial((s) => s.log)
  const viewport = useRef<HTMLDivElement>(null)
  useEffect(() => {
    viewport.current?.scrollTo({ top: viewport.current.scrollHeight })
  }, [log])
  return (
    <section className="log-panel" aria-label="Cutter log">
      <Group justify="space-between" px="sm" py={4} style={{ borderBottom: '1px solid var(--line)' }}>
        <Text size="xs" fw={600}>
          Cutter log
        </Text>
        <CloseButton size="sm" aria-label="Close log" onClick={() => studio.set({ logOpen: false })} />
      </Group>
      <ScrollArea flex={1} mih={0} viewportRef={viewport} px="sm" py={6}>
        {log.length === 0 && (
          <Text size="xs" c="dimmed">
            Connections, transfers and errors appear here.
          </Text>
        )}
        {log.map((entry) => (
          <Text key={entry.id} size="xs" className="mono" c={entry.tone === 'error' ? 'red' : undefined}>
            {entry.at.toLocaleTimeString([], { hour12: false })} {entry.text}
          </Text>
        ))}
      </ScrollArea>
    </section>
  )
}
