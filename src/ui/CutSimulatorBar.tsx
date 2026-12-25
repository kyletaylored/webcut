import { ActionIcon, SegmentedControl, Slider, Text, Tooltip } from '@mantine/core'
import {
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconPlayerSkipBackFilled,
  IconX,
} from '@tabler/icons-react'
import { useEffect } from 'react'
import { playback, SPEEDS, toggleSimulation, usePlayback, type Playback } from '../app/simulation'
import { useJob } from '../app/store'
import { bladeAt } from '../core/simulate'
import { formatClock } from './format'

export function CutSimulatorBar() {
  const { timeline } = useJob()
  const { seconds, playing, speed } = usePlayback((p) => p)
  const duration = timeline.durationSeconds
  const blade = bladeAt(timeline, seconds)

  // An edit changes the moves, so the old position no longer means anything.
  useEffect(() => {
    playback.set({ seconds: 0 })
  }, [timeline])

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const state = playback.get()
      const next = state.seconds + (Math.max(0, now - last) / 1000) * state.speed
      last = now
      if (next >= duration) {
        playback.set({ seconds: duration, playing: false })
        return
      }
      playback.set({ seconds: next })
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, duration])

  const atEnd = seconds >= duration
  const phase = atEnd ? 'Finished' : blade.cutting ? 'Cutting' : 'Travelling'

  return (
    <div className="dock-bar" role="group" aria-label="Cut simulator">
      <Tooltip label={playing ? 'Pause' : 'Play'}>
        <ActionIcon
          variant="filled"
          size={32}
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={duration === 0}
          onClick={() =>
            playback.set({ playing: !playing, ...(atEnd && !playing ? { seconds: 0 } : {}) })
          }
        >
          {playing ? <IconPlayerPauseFilled size={16} /> : <IconPlayerPlayFilled size={16} />}
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Reset">
        <ActionIcon
          variant="default"
          size={32}
          aria-label="Reset"
          onClick={() => playback.set({ seconds: 0, playing: false })}
        >
          <IconPlayerSkipBackFilled size={14} />
        </ActionIcon>
      </Tooltip>
      <SegmentedControl
        size="xs"
        aria-label="Speed"
        value={String(speed)}
        onChange={(value) => playback.set({ speed: Number(value) as Playback['speed'] })}
        data={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))}
      />
      <Slider
        flex="1 1 140px"
        size="sm"
        min={0}
        max={Math.max(duration, 0.001)}
        step={Math.max(duration / 1000, 0.001)}
        value={seconds}
        label={null}
        thumbLabel="Simulation time"
        onChange={(value) => playback.set({ seconds: value, playing: false })}
      />
      <Text size="xs" className="mono" w={92} ta="right" title="Time at nominal speeds, not your cutter's">
        {formatClock(seconds)} / {formatClock(duration)}
      </Text>
      <Text size="xs" w={62} c="dimmed">
        {phase}
      </Text>
      <Tooltip label="Close simulator">
        <ActionIcon variant="subtle" color="gray" aria-label="Close simulator" onClick={toggleSimulation}>
          <IconX size={16} />
        </ActionIcon>
      </Tooltip>
    </div>
  )
}
