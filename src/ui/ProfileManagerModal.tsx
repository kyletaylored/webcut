import {
  Alert,
  Badge,
  Button,
  Checkbox,
  FileButton,
  Group,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core'
import { IconAlertTriangle, IconCopy, IconDownload, IconUpload } from '@tabler/icons-react'
import { useRef, useState } from 'react'
import { downloadProfile } from '../app/files'
import { ALIGNMENT_MM, alignmentCommand, orientationCommand, sizeTestCommand, sweepCommand } from '../app/sample'
import { useSerial } from '../app/serial'
import {
  chooseProfile,
  editRecipe,
  loadAndFit,
  notify,
  removeProfile,
  saveProfile,
  studio,
  useProfile,
  useProject,
  useStudio,
} from '../app/store'
import { sweepOffsets } from '../core/bladeOffset'
import {
  parseMachineProfile,
  ValidationError,
  type MachineProfile,
  type OriginCorner,
} from '../core/recipe'
import { axesMirrorOutput } from '../drivers/hpgl'
import {
  copyProfile,
  correctOrientation,
  correctPointerOffset,
  correctSize,
  isBuiltIn,
  listProfiles,
  parseProfileText,
  SEEN_SHAPES,
} from '../drivers/profiles'
import { NumberField } from './fields'

const closeDialog = () => studio.set({ dialog: null })

export function ProfileManagerModal() {
  const opened = useStudio((s) => s.dialog === 'profiles')
  return (
    <Modal opened={opened} onClose={closeDialog} title="Machine profiles" size="lg" centered>
      <ProfileManager />
    </Modal>
  )
}

function ProfileManager() {
  const profile = useProfile()
  const own = useStudio((s) => s.profiles)
  const reset = useRef<() => void>(null)
  const mine = own.some(({ id }) => id === profile.id)
  const builtIn = isBuiltIn(profile.id)

  const importFile = async (file: File | null) => {
    reset.current?.()
    if (!file) return
    try {
      if (file.size > 1024 * 1024) throw new Error('The file is too large to be a profile.')
      const imported = parseProfileText(await file.text())
      saveProfile(imported)
      chooseProfile(imported.id)
      notify('info', `Imported ${imported.name}`)
    } catch (error) {
      notify('error', `Could not import ${file.name}`, explain(error))
    }
  }

  return (
    <Stack>
      <Group align="end" gap="xs">
        <Select
          flex={1}
          label="Machine"
          data={listProfiles(own).map((p) => ({ value: p.id, label: p.name }))}
          value={profile.id}
          onChange={(id) => id && id !== profile.id && chooseProfile(id)}
        />
        <Badge variant="light" color={mine ? 'cyan' : 'gray'} tt="none" fw={500} mb={8}>
          {!mine ? 'Built in' : builtIn ? 'Changed by you' : 'Yours'}
        </Badge>
      </Group>
      <Group gap="xs">
        <Button
          size="xs"
          variant="default"
          leftSection={<IconCopy size={16} />}
          onClick={() => {
            const copy = copyProfile(profile, `${profile.name.slice(0, 190)} (copy)`, own)
            saveProfile(copy)
            chooseProfile(copy.id)
          }}
        >
          Duplicate
        </Button>
        <FileButton resetRef={reset} accept=".json,application/json" onChange={(file) => void importFile(file)}>
          {(props) => (
            <Button size="xs" variant="default" leftSection={<IconUpload size={16} />} onClick={props.onClick}>
              Import JSON
            </Button>
          )}
        </FileButton>
        <Button size="xs" variant="default" leftSection={<IconDownload size={16} />} onClick={() => downloadProfile(profile)}>
          Export JSON
        </Button>
        {mine && (
          <Button size="xs" variant="subtle" color="red" onClick={() => removeProfile(profile.id)}>
            {builtIn ? 'Restore built-in values' : 'Delete'}
          </Button>
        )}
      </Group>
      <Tabs defaultValue="settings" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="settings">Settings</Tabs.Tab>
          <Tabs.Tab value="direction">Direction</Tabs.Tab>
          <Tabs.Tab value="size">Size</Tabs.Tab>
          <Tabs.Tab value="alignment">Pointer</Tabs.Tab>
          <Tabs.Tab value="blade">Blade offset</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="settings">
          <ProfileForm key={JSON.stringify(profile)} profile={profile} />
        </Tabs.Panel>
        <Tabs.Panel value="direction">
          <Direction key={JSON.stringify([profile.id, profile.axes, profile.origin.corner])} profile={profile} />
        </Tabs.Panel>
        <Tabs.Panel value="size">
          <SizeCheck key={JSON.stringify([profile.id, profile.hpgl])} profile={profile} />
        </Tabs.Panel>
        <Tabs.Panel value="alignment">
          <Alignment key={JSON.stringify(profile.origin)} profile={profile} />
        </Tabs.Panel>
        <Tabs.Panel value="blade">
          <BladeSweep profile={profile} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  )
}

function explain(error: unknown): string {
  if (error instanceof ValidationError) return error.issues.slice(0, 4).join('; ')
  return error instanceof Error ? error.message : String(error)
}

const CORNER_OPTIONS: { value: OriginCorner; label: string }[] = [
  { value: 'front-right', label: 'Front right' },
  { value: 'front-left', label: 'Front left' },
  { value: 'back-right', label: 'Back right' },
  { value: 'back-left', label: 'Back left' },
]

const fromPercent = (percent: number) => Number((percent / 100).toFixed(6))

function ProfileForm({ profile }: { profile: MachineProfile }) {
  const [draft, setDraft] = useState(profile)
  const [problem, setProblem] = useState<string | null>(null)
  const connected = useSerial((s) => s.status !== 'disconnected')
  const changed = JSON.stringify(draft) !== JSON.stringify(profile)
  const { media, axes, origin, hpgl, serial, streaming, blade } = draft

  const update = (change: Partial<MachineProfile>) => {
    setDraft((current) => ({ ...current, ...change }))
    setProblem(null)
  }
  const save = () => {
    try {
      if (changed) saveProfile(parseMachineProfile(draft))
    } catch (error) {
      setProblem(explain(error))
    }
  }

  return (
    <Stack gap="sm">
      <TextInput label="Name" maxLength={200} value={draft.name} onChange={(event) => update({ name: event.currentTarget.value })} />
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="sm">
        <NumberField
          label="Cutting width (mm)"
          description="How far the blade can reach"
          value={media.cuttingWidthMm}
          min={10}
          max={10_000}
          onCommit={(cuttingWidthMm) => update({ media: { ...media, cuttingWidthMm } })}
        />
        <NumberField
          label="Longest feed (mm)"
          description="0 for a roll with no limit"
          value={media.maxFeedMm ?? 0}
          min={0}
          max={100_000}
          onCommit={(mm) => update({ media: { ...media, maxFeedMm: mm === 0 ? null : mm } })}
        />
        <Select
          label="Origin corner"
          description="Seen from the front of the machine"
          data={CORNER_OPTIONS}
          value={origin.corner}
          onChange={(corner) => corner && update({ origin: { ...origin, corner: corner as OriginCorner } })}
        />
        <Select
          label="Line up with"
          description="What marks the start point"
          data={[
            { value: 'laser', label: 'Laser pointer' },
            { value: 'led', label: 'LED pointer' },
            { value: 'blade', label: 'Blade tip' },
          ]}
          value={origin.alignment}
          onChange={(alignment) =>
            alignment &&
            update({ origin: { ...origin, alignment: alignment as MachineProfile['origin']['alignment'] } })
          }
        />
        <NumberField
          label="Pointer correction across (mm)"
          value={origin.offsetMm.x}
          min={-1000}
          max={1000}
          onCommit={(x) => update({ origin: { ...origin, offsetMm: { ...origin.offsetMm, x } } })}
        />
        <NumberField
          label="Pointer correction along feed (mm)"
          value={origin.offsetMm.y}
          min={-1000}
          max={1000}
          onCommit={(y) => update({ origin: { ...origin, offsetMm: { ...origin.offsetMm, y } } })}
        />
      </SimpleGrid>
      <Group gap="lg">
        <Checkbox label="Feed on the X axis" checked={axes.swapXY} onChange={(e) => update({ axes: { ...axes, swapXY: e.currentTarget.checked } })} />
        <Checkbox label="Flip X" checked={axes.invertX} onChange={(e) => update({ axes: { ...axes, invertX: e.currentTarget.checked } })} />
        <Checkbox label="Flip Y" checked={axes.invertY} onChange={(e) => update({ axes: { ...axes, invertY: e.currentTarget.checked } })} />
      </Group>
      {axesMirrorOutput(axes, origin.corner) && (
        <Alert color="yellow" variant="light" icon={<IconAlertTriangle />}>
          With this origin corner, these axis settings cut a mirror image.
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" verticalSpacing="sm">
        <Select
          label="Baud rate"
          data={serial.supportedBaudRates.map(String)}
          value={String(serial.baudRate)}
          onChange={(rate) => rate && update({ serial: { ...serial, baudRate: Number(rate) } })}
        />
        <Select
          label="Flow control"
          data={serial.supportedFlowControls.map((flow) => ({
            value: flow,
            label: flow === 'hardware' ? 'Hardware' : 'None',
          }))}
          value={serial.flowControl}
          onChange={(flow) => flow && update({ serial: { ...serial, flowControl: flow as 'none' | 'hardware' } })}
        />
        <NumberField
          label="Chunk size (bytes)"
          value={streaming.chunkSizeBytes}
          min={1}
          max={4096}
          allowDecimal={false}
          onCommit={(chunkSizeBytes) => update({ streaming: { ...streaming, chunkSizeBytes } })}
        />
        <NumberField
          label="Chunk delay (ms)"
          value={streaming.interChunkDelayMs}
          min={0}
          max={10_000}
          allowDecimal={false}
          onCommit={(interChunkDelayMs) => update({ streaming: { ...streaming, interChunkDelayMs } })}
        />
        <NumberField
          label="Default blade offset (mm)"
          value={blade.offsetMm}
          min={0}
          max={5}
          step={0.05}
          onCommit={(offsetMm) => update({ blade: { offsetMm } })}
        />
        <NumberField
          label="Machine units per mm"
          value={hpgl.unitsPerMm}
          min={1}
          max={1000}
          onCommit={(unitsPerMm) => update({ hpgl: { ...hpgl, unitsPerMm } })}
        />
        <NumberField
          label="Size correction across (%)"
          value={hpgl.scaleAcross * 100}
          min={80}
          max={125}
          step={0.1}
          onCommit={(percent) => update({ hpgl: { ...hpgl, scaleAcross: fromPercent(percent) } })}
        />
        <NumberField
          label="Size correction along feed (%)"
          value={hpgl.scaleFeed * 100}
          min={80}
          max={125}
          step={0.1}
          onCommit={(percent) => update({ hpgl: { ...hpgl, scaleFeed: fromPercent(percent) } })}
        />
      </SimpleGrid>
      {problem && (
        <Alert color="red" variant="light" icon={<IconAlertTriangle />}>
          {problem}
        </Alert>
      )}
      <Group justify="space-between">
        <Text size="xs" c="dimmed">
          {connected
            ? 'Reconnect the cutter for a new baud rate or flow control to take effect.'
            : 'Saved in this browser. Export the profile to use it elsewhere.'}
        </Text>
        <Group gap="xs">
          <Button variant="default" disabled={!changed} onClick={() => setDraft(profile)}>
            Undo changes
          </Button>
          <Button onClick={save}>
            Save profile
          </Button>
        </Group>
      </Group>
    </Stack>
  )
}

const MIRROR_HELP =
  "A cutter's own settings can mirror its output. Check for a mirror option on its control panel first, and make sure you are looking at the side that was cut."

function Direction({ profile }: { profile: MachineProfile }) {
  const [picked, setPicked] = useState<number | null>(null)
  const seen = picked === null ? null : SEEN_SHAPES[picked]!
  const fixed = seen && correctOrientation(profile, seen)
  const upright = fixed === profile
  const mirrored = fixed !== null && !upright && axesMirrorOutput(fixed.axes, fixed.origin.corner)
  const corner = CORNER_OPTIONS.find(({ value }) => value === fixed?.origin.corner)?.label.toLowerCase()
  return (
    <Stack gap="sm">
      <Text size="sm">
        Do this first on a new machine. It shows which way the cutter's axes run, so jobs come out the
        right way round.
      </Text>
      <ol className="steps">
        <li>
          Set the origin with about 60 mm of clear material on every side, because the shape may land in
          an unexpected direction. Then cut the test shape, which is 30 x 40 mm.
          <Group mt={6}>
            <Button
              size="xs"
              variant="default"
              onClick={() => {
                if (loadAndFit(orientationCommand)) closeDialog()
              }}
            >
              Load direction test
            </Button>
            <Text size="xs" c="dimmed">
              Replaces the artwork. Undo brings it back.
            </Text>
          </Group>
        </li>
        <li>Leave the material in the machine and look at the cut from the front of the cutter.</li>
        <li>Choose the picture that matches what you see.</li>
      </ol>
      <SimpleGrid cols={{ base: 4, xs: 8 }} spacing="xs" role="radiogroup" aria-label="How the shape came out">
        {SEEN_SHAPES.map(({ mirrored, turnDeg }, i) => (
          <Button
            key={i}
            h={56}
            p={4}
            role="radio"
            aria-checked={picked === i}
            aria-label={`${mirrored ? 'Mirrored' : 'Not mirrored'}, ${turnDeg === 0 ? 'upright' : `turned ${turnDeg} degrees clockwise`}`}
            variant={picked === i ? 'light' : 'default'}
            onClick={() => setPicked(i)}
          >
            <svg width={40} height={40} viewBox="-22 -22 44 44" aria-hidden>
              <path
                d="M-15 -20H15V-11H-5V-4H8V5H-5V20H-15Z"
                transform={`rotate(${turnDeg})${mirrored ? ' scale(-1 1)' : ''}`}
                fill="currentColor"
              />
            </svg>
          </Button>
        ))}
      </SimpleGrid>
      {upright && <Text size="sm">That is right. This profile's directions need no change.</Text>}
      {fixed && !upright && (
        <>
          {mirrored && (
            <Alert color="yellow" variant="light" icon={<IconAlertTriangle />} title="This is a mirror image">
              {MIRROR_HELP} If it still comes out like this, apply the change. Diagnostics will go on
              warning about mirrored axes, which you can ignore for this machine.
            </Alert>
          )}
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm">
              The machine counts from its {corner} corner, with the feed on the{' '}
              {fixed.axes.swapXY ? 'X' : 'Y'} axis. Any pointer correction will be cleared.
            </Text>
            <Button
              flex="none"
              onClick={() => {
                saveProfile(fixed)
                notify('info', 'Directions saved', 'Cut the test shape again to check that it is upright.')
              }}
            >
              Apply
            </Button>
          </Group>
        </>
      )}
    </Stack>
  )
}

const SIZE_TEST_MM = 200

function SizeCheck({ profile }: { profile: MachineProfile }) {
  const { source, recipe } = useProject()
  const { cuttingWidthMm, maxFeedMm } = profile.media
  // Room for the square, its distance from the origin and the blade's swing.
  const largest = Math.max(20, Math.min(SIZE_TEST_MM, Math.floor(Math.min(cuttingWidthMm, maxFeedMm ?? Infinity) - 25)))
  const [sizeMm, setSizeMm] = useState(largest)
  const { scaleX, scaleY } = recipe.transform
  const loaded = source.kind === 'test-cut' && source.levels === 1 && scaleX === 1 && scaleY === 1
  const cutMm = loaded ? source.sizeMm : null
  const [across, setAcross] = useState<number | null>(null)
  const [feed, setFeed] = useState<number | null>(null)
  const { scaleAcross, scaleFeed } = profile.hpgl
  const apply = () => {
    if (cutMm === null) return
    const measured = { acrossMm: across ?? cutMm, feedMm: feed ?? cutMm }
    if (measured.acrossMm === cutMm && measured.feedMm === cutMm) {
      notify('info', 'The size is right', 'Those measurements need no correction.')
      return
    }
    try {
      saveProfile(correctSize(profile, cutMm, measured))
      notify('info', 'Size correction saved', 'Cut the square again to check it.')
    } catch {
      notify(
        'error',
        'That is too far out to correct',
        'Check the measurements, then the machine units per mm under Settings.',
      )
    }
  }
  return (
    <Stack gap="sm">
      <Text size="sm">
        Cut a square of a known size and measure it. Each direction gets its own correction, because
        the rollers and the carriage can be out by different amounts.
      </Text>
      <Group align="end">
        <NumberField label="Square size (mm)" value={sizeMm} min={20} max={largest} onCommit={setSizeMm} />
        <Button
          variant="default"
          size="xs"
          onClick={() => {
            if (loadAndFit(sizeTestCommand(sizeMm))) closeDialog()
          }}
        >
          Load square
        </Button>
        <Text size="xs" c="dimmed">
          Larger is more accurate. Replaces the artwork.
        </Text>
      </Group>
      {cutMm !== null && (
        <>
          <Text size="sm">Measure the {cutMm} mm square from cut line to cut line.</Text>
          <Group grow align="end">
            <NumberField label="Measured across the roll (mm)" value={across ?? cutMm} min={1} max={1000} step={0.1} onCommit={setAcross} />
            <NumberField label="Measured along the feed (mm)" value={feed ?? cutMm} min={1} max={1000} step={0.1} onCommit={setFeed} />
          </Group>
        </>
      )}
      <Group justify="space-between">
        <Text size="xs" c="dimmed">
          Current correction:{' '}
          <span className="mono">
            {Number((scaleAcross * 100).toFixed(3))}% across, {Number((scaleFeed * 100).toFixed(3))}% along feed
          </span>
        </Text>
        <Button disabled={cutMm === null} onClick={apply}>
          Apply correction
        </Button>
      </Group>
    </Stack>
  )
}

function Alignment({ profile }: { profile: MachineProfile }) {
  const [across, setAcross] = useState(ALIGNMENT_MM)
  const [feed, setFeed] = useState(ALIGNMENT_MM)
  const { offsetMm, corner, alignment } = profile.origin
  const { swapXY, invertX, invertY } = profile.axes
  const acrossFlipped = swapXY ? invertY : invertX
  const pointer = { laser: 'laser dot', led: 'LED dot', blade: 'blade tip' }[alignment]
  const side = corner.endsWith('right') ? 'right' : 'left'
  const edge = corner.startsWith('front') ? 'front' : 'back'
  return (
    <Stack gap="sm">
      {acrossFlipped && (
        <Alert color="yellow" variant="light" icon={<IconAlertTriangle />}>
          This profile flips the axis across the roll, so the machine counts from the far side. Only the
          distance along the feed can be corrected here. Set the correction across under Settings.
        </Alert>
      )}
      <Text size="sm">
        A pointer rarely sits exactly over the blade. Cut one square, measure where it landed, and the
        profile makes up the difference.
      </Text>
      <ol className="steps">
        <li>
          Mark a small cross on scrap material and set the origin with the {pointer} on it.
        </li>
        <li>
          Cut the alignment square. It should start {ALIGNMENT_MM} mm from the cross{' '}
          {acrossFlipped ? 'along the feed' : 'in both directions'}.
          <Group mt={6}>
            <Button
              size="xs"
              variant="default"
              onClick={() => {
                if (loadAndFit(alignmentCommand)) closeDialog()
              }}
            >
              Load alignment square
            </Button>
            <Text size="xs" c="dimmed">
              Replaces the artwork. Undo brings it back.
            </Text>
          </Group>
        </li>
        <li>Measure from the cross to the nearest sides of the square, then enter both distances.</li>
      </ol>
      <Group grow align="end">
        <NumberField label={`To its ${side} side, across (mm)`} disabled={acrossFlipped} value={across} min={-500} max={500} step={0.1} onCommit={setAcross} />
        <NumberField label={`To its ${edge} side, along the feed (mm)`} value={feed} min={-500} max={500} step={0.1} onCommit={setFeed} />
      </Group>
      <Group justify="space-between">
        <Text size="xs" c="dimmed">
          Current correction: <span className="mono">X {offsetMm.x}, Y {offsetMm.y} mm</span>
        </Text>
        <Button
          onClick={() => {
            const expected = { x: ALIGNMENT_MM, y: ALIGNMENT_MM }
            if (across === expected.x && feed === expected.y) {
              notify('info', 'Already lined up', 'Those distances need no correction.')
              return
            }
            try {
              saveProfile(correctPointerOffset(profile, expected, { x: across, y: feed }))
              notify('info', 'Pointer correction saved', 'Cut the square again to check it.')
            } catch (error) {
              notify('error', 'That correction is too large', explain(error))
            }
          }}
        >
          Apply correction
        </Button>
      </Group>
    </Stack>
  )
}

function BladeSweep({ profile }: { profile: MachineProfile }) {
  const { source, recipe } = useProject()
  const [range, setRange] = useState({ fromMm: 0.15, toMm: 0.35, steps: 5 })
  const valid = range.fromMm < range.toMm
  const cut = source.kind === 'offset-sweep' ? source : null
  const current = recipe.blade.offsetMm ?? profile.blade.offsetMm
  return (
    <Stack gap="sm">
      <Text size="sm">
        A drag knife trails behind its holder. If the offset is too small, corners come out rounded. If it
        is too large, they get little spikes. Cut the same shapes with a range of offsets and keep the
        sharpest.
      </Text>
      <Group grow align="end">
        <NumberField label="From (mm)" value={range.fromMm} min={0} max={5} step={0.05} onCommit={(fromMm) => setRange({ ...range, fromMm })} />
        <NumberField label="To (mm)" value={range.toMm} min={0} max={5} step={0.05} onCommit={(toMm) => setRange({ ...range, toMm })} />
        <NumberField label="Tiles" value={range.steps} min={2} max={15} allowDecimal={false} onCommit={(steps) => setRange({ ...range, steps })} />
      </Group>
      <Group justify="space-between">
        <Text size="xs" c={valid ? 'dimmed' : 'red'}>
          {valid ? 'Replaces the artwork. Undo brings it back.' : 'The last offset must be larger than the first.'}
        </Text>
        <Button disabled={!valid} variant={cut ? 'default' : 'filled'} onClick={() => loadAndFit(sweepCommand(range))}>
          Load sweep
        </Button>
      </Group>
      {cut && (
        <Table withTableBorder fz="sm" verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Small squares by the tile</Table.Th>
              <Table.Th>Blade offset</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {sweepOffsets(cut).map((offsetMm, i) => (
              <Table.Tr key={offsetMm}>
                <Table.Td className="mono">{i + 1}</Table.Td>
                <Table.Td className="mono">{offsetMm} mm</Table.Td>
                <Table.Td ta="right">
                  <Button
                    size="compact-xs"
                    variant="default"
                    disabled={current === offsetMm && profile.blade.offsetMm === offsetMm}
                    onClick={() => {
                      saveProfile({ ...profile, blade: { offsetMm } })
                      if (recipe.blade.offsetMm !== null) editRecipe('blade offset', { blade: { offsetMm: null } })
                      notify('info', `Blade offset set to ${offsetMm} mm`, 'Saved in the machine profile.')
                    }}
                  >
                    Use this
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  )
}
