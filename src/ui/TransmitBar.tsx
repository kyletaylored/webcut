import { Button, Progress, Text, Tooltip } from '@mantine/core'
import { IconPlayerPause, IconPlayerPlay, IconPlayerStopFilled } from '@tabler/icons-react'
import { isBusy, serial, useSerial } from '../app/serial'

/** Progress and controls for the job being sent. */
export function TransmitBar() {
  const busy = useSerial(isBusy)
  const transmission = useSerial((s) => s.transmission)
  if (!busy || !transmission) return null
  const { name, sentBytes, totalBytes, phase } = transmission
  const percent = Math.floor((sentBytes / totalBytes) * 100)
  const paused = phase === 'paused'
  const stopping = phase === 'stopping'
  return (
    <div className="dock-bar" role="group" aria-label="Sending to cutter">
      <Text size="sm" truncate maw={240}>
        {stopping ? 'Waiting for the cutter to stop' : paused ? 'Paused' : 'Sending'} {name}
      </Text>
      <Progress flex="1 1 120px" value={percent} aria-label="Sent" />
      <Text size="sm" className="mono" w={42} ta="right">
        {percent}%
      </Text>
      <Button
        size="xs"
        variant="default"
        disabled={stopping}
        leftSection={paused ? <IconPlayerPlay size={15} /> : <IconPlayerPause size={15} />}
        onClick={paused ? serial.resume : serial.pause}
      >
        {paused ? 'Resume' : 'Pause'}
      </Button>
      <Tooltip label={stopping ? 'Close the port without lifting the blade' : 'Stop and lift the blade (Esc)'}>
        <Button
          size="xs"
          color="red"
          leftSection={<IconPlayerStopFilled size={14} />}
          onClick={serial.stop}
        >
          {stopping ? 'Force stop' : 'Stop'}
        </Button>
      </Tooltip>
    </div>
  )
}
