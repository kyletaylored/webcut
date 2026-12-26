import {
  Alert,
  Button,
  Checkbox,
  CopyButton,
  Group,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
} from '@mantine/core'
import {
  IconAlertTriangle,
  IconCheck,
  IconCircleCheck,
  IconCopy,
  IconDownload,
  IconExclamationCircle,
  IconLink,
  IconSettings,
} from '@tabler/icons-react'
import { useMemo, useState } from 'react'
import { downloadHpgl, downloadRecipe, shareProject } from '../app/files'
import { useSerial } from '../app/serial'
import {
  chooseProfile,
  dispatch,
  editRecipe,
  studio,
  toggleNest,
  transmitSeconds,
  updateSettings,
  useArtwork,
  useJob,
  useProfile,
  useProject,
  useStudio,
  type InspectorTab,
} from '../app/store'
import type { DiagnosticCode } from '../core/diagnostics'
import { computeBounds } from '../core/geometry'
import { transformArtwork } from '../core/layout'
import { MAX_REORDERED_PATHS } from '../core/project'
import { compileMarkedPasses } from '../drivers/hpgl'
import { listProfiles } from '../drivers/profiles'
import { EditTab } from './EditTab'
import { GridFields, MirrorSwitch, NestFields, NumberField, Section } from './fields'
import { formatBytes, formatCount, formatDuration, formatSize, plural } from './format'
import { PassesTab } from './PassesTab'
import { wrapDegrees } from './transformMath'

export function InspectorDrawer() {
  const tab = useStudio((s) => s.inspectorTab)
  const { report } = useJob()
  const problems = report.diagnostics.length
  const edits = useProject().recipe.edits.length
  return (
    <Tabs
      value={tab}
      onChange={(value) => value && studio.set({ inspectorTab: value as InspectorTab })}
      h="100%"
      display="flex"
      style={{ flexDirection: 'column' }}
      keepMounted={false}
    >
      <Tabs.List grow className="inspector-tabs">
        <Tabs.Tab value="job">Job</Tabs.Tab>
        <Tabs.Tab
          value="edit"
          rightSection={
            edits > 0 && (
              <Text span size="xs" className="mono" c="dimmed" aria-label={plural(edits, 'edit')}>
                {edits}
              </Text>
            )
          }
        >
          Edit
        </Tabs.Tab>
        <Tabs.Tab value="passes">Passes</Tabs.Tab>
        <Tabs.Tab value="recipe">Recipe</Tabs.Tab>
        <Tabs.Tab
          value="diagnostics"
          rightSection={
            problems > 0 && (
              <Text span size="xs" className="mono" c={report.hasErrors ? 'red' : 'yellow'}>
                {formatCount(problems)}
              </Text>
            )
          }
        >
          Diagnostics
        </Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="job" flex={1} mih={0}>
        <ScrollArea h="100%" type="auto">
          <JobTab />
        </ScrollArea>
      </Tabs.Panel>
      <Tabs.Panel value="edit" flex={1} mih={0}>
        <ScrollArea h="100%" type="auto">
          <EditTab />
        </ScrollArea>
      </Tabs.Panel>
      <Tabs.Panel value="passes" flex={1} mih={0}>
        <ScrollArea h="100%" type="auto">
          <PassesTab />
        </ScrollArea>
      </Tabs.Panel>
      <Tabs.Panel value="recipe" flex={1} mih={0}>
        <RecipeTab />
      </Tabs.Panel>
      <Tabs.Panel value="diagnostics" flex={1} mih={0}>
        <ScrollArea h="100%" type="auto">
          <DiagnosticsTab />
        </ScrollArea>
      </Tabs.Panel>
    </Tabs>
  )
}

function JobTab() {
  const { recipe, rollWidthMm } = useProject()
  const artwork = useArtwork()
  const profile = useProfile()
  const settings = useStudio((s) => s.settings)
  const profiles = useStudio((s) => s.profiles)
  const connected = useSerial((s) => s.status !== 'disconnected')
  const { transform, placement, weeding, blade } = recipe
  const copySize = useMemo(
    () => computeBounds(transformArtwork(artwork.polylines, transform)),
    [artwork, transform],
  )

  return (
    <>
      <Section title="Machine">
        <Select
          label="Profile"
          data={listProfiles(profiles).map((p) => ({ value: p.id, label: p.name }))}
          value={profile.id}
          onChange={(id) => id && id !== profile.id && chooseProfile(id)}
        />
        <Button
          size="xs"
          variant="default"
          leftSection={<IconSettings size={16} />}
          onClick={() => studio.set({ dialog: 'profiles' })}
        >
          Manage and calibrate
        </Button>
        <NumberField
          label="Roll width (mm)"
          value={rollWidthMm}
          min={10}
          max={profile.media.cuttingWidthMm}
          onCommit={(mm) => dispatch({ type: 'set-roll-width', rollWidthMm: mm }, 'roll')}
        />
      </Section>

      <Section title="Placement">
        <Group grow gap="xs">
          <NumberField
            label="X from origin (mm)"
            value={placement.xMm}
            min={0}
            max={100_000}
            onCommit={(xMm) => editRecipe('move', { placement: { xMm } }, 'x')}
          />
          <NumberField
            label="Y from origin (mm)"
            value={placement.yMm}
            min={0}
            max={100_000}
            onCommit={(yMm) => editRecipe('move', { placement: { yMm } }, 'y')}
          />
        </Group>
        <Group grow gap="xs">
          <NumberField
            label="Scale (%)"
            value={transform.scaleX * 100}
            min={0.1}
            max={10_000}
            onCommit={(percent) => {
              // Keep the proportions of artwork that was scaled unevenly.
              const scaleX = percent / 100
              const scaleY = (transform.scaleY * scaleX) / transform.scaleX
              editRecipe('scale', { transform: { scaleX, scaleY } }, 'scale')
            }}
          />
          <NumberField
            label="Rotation (°)"
            value={transform.rotateDeg}
            min={-360}
            max={360}
            onCommit={(degrees) =>
              editRecipe('rotate', { transform: { rotateDeg: wrapDegrees(degrees) } }, 'rotate')
            }
          />
        </Group>
        {copySize && (
          <Text size="xs" c="dimmed">
            Each copy is <span className="mono">{formatSize(copySize)}</span>
          </Text>
        )}
        <MirrorSwitch />
      </Section>

      <Section title="Copies">
        <SegmentedControl
          size="xs"
          fullWidth
          aria-label="How copies are arranged"
          data={[
            { value: 'grid', label: 'Grid' },
            { value: 'nest', label: 'Auto-nest' },
          ]}
          value={recipe.nest.enabled ? 'nest' : 'grid'}
          onChange={toggleNest}
        />
        {recipe.nest.enabled ? <NestFields /> : <GridFields />}
      </Section>

      <Section title="Weeding">
        <Switch
          label="Weeding box"
          checked={weeding.box.enabled}
          onChange={(event) =>
            editRecipe('weeding box', { weedBox: { enabled: event.currentTarget.checked } })
          }
        />
        <Group grow gap="xs" align="end">
          <NumberField
            label="Box margin (mm)"
            value={weeding.box.marginMm}
            min={0}
            max={500}
            disabled={!weeding.box.enabled}
            onCommit={(marginMm) => editRecipe('box margin', { weedBox: { marginMm } }, 'margin')}
          />
          <Select
            label="Box around"
            data={[
              { value: 'job', label: 'Whole job' },
              { value: 'copy', label: recipe.nest.enabled ? 'Each piece' : 'Each copy' },
            ]}
            value={weeding.box.scope}
            disabled={!weeding.box.enabled}
            onChange={(scope) =>
              scope && editRecipe('weeding box', { weedBox: { scope: scope as 'job' | 'copy' } })
            }
          />
        </Group>
        <Group gap="lg">
          <Checkbox
            size="xs"
            label="Lines between rows"
            disabled={recipe.nest.enabled}
            checked={weeding.lines.betweenRows}
            onChange={(event) =>
              editRecipe('weeding lines', {
                weedLines: { betweenRows: event.currentTarget.checked },
              })
            }
          />
          <Checkbox
            size="xs"
            label="Between columns"
            disabled={recipe.nest.enabled}
            checked={weeding.lines.betweenColumns}
            onChange={(event) =>
              editRecipe('weeding lines', {
                weedLines: { betweenColumns: event.currentTarget.checked },
              })
            }
          />
        </Group>
      </Section>

      <Section title="Blade and curves">
        <Switch
          label="Compensate for blade offset"
          checked={blade.compensate}
          onChange={(event) =>
            editRecipe('blade offset', { blade: { compensate: event.currentTarget.checked } })
          }
        />
        <Group grow gap="xs">
          <NumberField
            label="Blade offset (mm)"
            value={blade.offsetMm ?? profile.blade.offsetMm}
            min={0}
            max={5}
            step={0.05}
            disabled={!blade.compensate}
            onCommit={(offsetMm) => editRecipe('blade offset', { blade: { offsetMm } }, 'offset')}
          />
          <NumberField
            label="Overcut (mm)"
            value={blade.overcutMm}
            min={0}
            max={20}
            step={0.1}
            disabled={!blade.compensate}
            onCommit={(overcutMm) => editRecipe('overcut', { blade: { overcutMm } }, 'overcut')}
          />
        </Group>
        <Switch
          label="Point the blade before cutting"
          description="Makes a short cut beside the job, then turns the blade into each path's first corner"
          checked={blade.alignStart}
          disabled={!blade.compensate}
          onChange={(event) =>
            editRecipe('blade start', { blade: { alignStart: event.currentTarget.checked } })
          }
        />
        <NumberField
          label="Curve tolerance (mm)"
          description="Smaller follows SVG curves more closely but sends more data"
          value={recipe.import.chordToleranceMm}
          min={0.005}
          max={5}
          step={0.005}
          onCommit={(chordToleranceMm) =>
            editRecipe('curve tolerance', { import: { chordToleranceMm } }, 'tolerance')
          }
        />
      </Section>

      <Section title="Connection and pacing">
        <Group grow gap="xs">
          <Select
            label="Baud rate"
            data={profile.serial.supportedBaudRates.map(String)}
            value={String(settings.baudRate)}
            disabled={connected}
            onChange={(rate) => rate && updateSettings({ baudRate: Number(rate) })}
          />
          <Select
            label="Flow control"
            data={profile.serial.supportedFlowControls.map((flow) => ({
              value: flow,
              label: flow === 'hardware' ? 'Hardware' : 'None',
            }))}
            value={settings.flowControl}
            disabled={connected}
            onChange={(flow) =>
              flow && updateSettings({ flowControl: flow as 'hardware' | 'none' })
            }
          />
        </Group>
        <Group grow gap="xs">
          <NumberField
            label="Chunk size (bytes)"
            value={settings.chunkSizeBytes}
            min={1}
            max={4096}
            allowDecimal={false}
            onCommit={(chunkSizeBytes) => updateSettings({ chunkSizeBytes })}
          />
          <NumberField
            label="Chunk delay (ms)"
            value={settings.interChunkDelayMs}
            min={0}
            max={10_000}
            allowDecimal={false}
            onCommit={(interChunkDelayMs) => updateSettings({ interChunkDelayMs })}
          />
        </Group>
        <Text size="xs" c="dimmed">
          {connected
            ? 'Disconnect the cutter to change its baud rate or flow control.'
            : 'Saved in this browser, not in the project.'}
        </Text>
      </Section>
    </>
  )
}

/** Rendering every line of a large job would freeze the page. */
const MAX_PREVIEW_LINES = 1500

function RecipeTab() {
  const [format, setFormat] = useState<'json' | 'hpgl'>('json')
  const { recipe } = useProject()
  const profile = useProfile()
  const { output: whole, passes } = useJob()
  const [chosenPass, setChosenPass] = useState('all')
  const [markers, setMarkers] = useState(false)
  // Edits can remove the pass being shown.
  const pass = passes.length > 1 ? passes.findIndex((p) => p.settings.id === chosenPass) : -1
  const marked = markers && pass < 0 && passes.length > 1
  const output = useMemo(() => {
    if (pass >= 0) return passes[pass]!.output
    if (!marked || !whole) return whole
    const groups = passes.map(({ settings, toolpath }) => ({ name: settings.name, polylines: toolpath }))
    return compileMarkedPasses(groups, profile)
  }, [marked, pass, passes, profile, whole])
  const json = useMemo(() => JSON.stringify(recipe, null, 2), [recipe])
  const full = format === 'json' ? json : (output?.hpgl ?? '')
  const lines = useMemo(
    () => (format === 'json' ? json.split('\n') : (output?.hpgl.match(/[^;]*;/g) ?? [])),
    [format, json, output],
  )
  const hidden = lines.length - MAX_PREVIEW_LINES

  return (
    <Stack gap={0} h="100%">
      <Group p="sm" gap="xs" justify="space-between" style={{ borderBottom: '1px solid var(--line)' }}>
        <SegmentedControl
          size="xs"
          value={format}
          onChange={(value) => setFormat(value as 'json' | 'hpgl')}
          data={[
            { value: 'json', label: 'JSON' },
            { value: 'hpgl', label: 'HPGL' },
          ]}
        />
        <Group gap={6}>
          <CopyButton value={full}>
            {({ copied, copy }) => (
              <Button
                size="compact-sm"
                variant="default"
                leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                onClick={copy}
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
          </CopyButton>
          <Button
            size="compact-sm"
            variant="default"
            leftSection={<IconDownload size={14} />}
            onClick={() =>
              format === 'json'
                ? downloadRecipe()
                : downloadHpgl({ pass: pass >= 0 ? pass : undefined, markers: marked })
            }
          >
            Download
          </Button>
        </Group>
      </Group>
      {format === 'hpgl' && passes.length > 1 && (
        <Stack p="sm" gap="xs" style={{ borderBottom: '1px solid var(--line)' }}>
          <Select
            size="xs"
            aria-label="Pass to show"
            data={[
              { value: 'all', label: 'All passes' },
              ...passes.map(({ settings }, i) => ({ value: settings.id, label: `${i + 1}. ${settings.name}` })),
            ]}
            value={pass >= 0 ? chosenPass : 'all'}
            onChange={(id) => setChosenPass(id ?? 'all')}
          />
          {pass < 0 && (
            <Checkbox
              size="xs"
              label="Mark passes with comments"
              description="For files only. Some cutters reject comments, so they are never sent."
              checked={markers}
              onChange={(event) => setMarkers(event.currentTarget.checked)}
            />
          )}
        </Stack>
      )}
      <Group px="sm" py={6} justify="space-between" style={{ borderBottom: '1px solid var(--line)' }}>
        <Text size="xs" c="dimmed">
          Share the whole project
        </Text>
        <Button
          size="compact-xs"
          variant="subtle"
          leftSection={<IconLink size={14} />}
          onClick={() => void shareProject()}
        >
          Copy link
        </Button>
      </Group>
      <ScrollArea flex={1} mih={0} type="auto">
        <pre className="code-view mono" aria-label={format === 'json' ? 'Cut recipe' : 'HPGL output'}>
          {lines.slice(0, MAX_PREVIEW_LINES).map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </pre>
        {hidden > 0 && (
          <Text size="xs" c="dimmed" px="sm" pb="sm">
            {plural(hidden, 'more line')} not shown. Copy and Download include everything.
          </Text>
        )}
      </ScrollArea>
    </Stack>
  )
}

const FINDING_TITLES: Record<DiagnosticCode, string> = {
  'empty-job': 'Nothing to cut',
  'non-finite': 'Invalid coordinates',
  'out-of-bounds': 'Outside the cutting area',
  'open-path': 'Unclosed paths',
  'micro-segment': 'Very short segments',
  'mirrored-axes': 'Mirrored machine axes',
  'nest-overflow': 'Pieces left out',
  'uncut-layer': 'Layers not cut',
  'empty-pass': 'Empty passes',
  'mixed-mirror': 'Mixed mirroring',
  'no-blade-alignment': 'Blade not pointed first',
}

const MAX_LISTED = 8

function DiagnosticsTab() {
  const job = useJob()
  const artwork = useArtwork()
  const profile = useProfile()
  const settings = useStudio((s) => s.settings)
  const { report, output } = job

  const groups = useMemo(() => {
    const byCode = new Map<DiagnosticCode, { severity: 'error' | 'warning'; messages: string[] }>()
    for (const { code, severity, message } of report.diagnostics) {
      const group = byCode.get(code) ?? { severity, messages: [] }
      group.messages.push(message)
      byCode.set(code, group)
    }
    return [...byCode]
  }, [report])

  const countOf = (code: DiagnosticCode) =>
    report.diagnostics.filter((d) => d.code === code).length
  const bytes = report.estimatedBytes
  const facts: [string, string][] = [
    ['Paths', formatCount(output?.pathCount ?? 0)],
    ['Job size', report.toolpathBounds ? formatSize(report.toolpathBounds) : 'None'],
    ['Outside cutting area', formatCount(countOf('out-of-bounds'))],
    ['Unclosed paths', formatCount(countOf('open-path'))],
    ['Paths with micro-segments', formatCount(countOf('micro-segment'))],
    ['HPGL size', bytes === null ? 'Unknown' : formatBytes(bytes)],
    [
      'Time to transmit',
      bytes === null ? 'Unknown' : formatDuration(transmitSeconds(bytes, profile, settings)),
    ],
  ]

  return (
    <Stack gap="md" p="md">
      <Table variant="vertical" fz="xs" withTableBorder>
        <Table.Tbody>
          {facts.map(([label, value]) => (
            <Table.Tr key={label}>
              <Table.Th fw={500}>{label}</Table.Th>
              <Table.Td className="mono" ta="right">
                {value}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed">
        Transmit time covers sending the data. Cutting can take longer.
      </Text>

      {groups.length === 0 && (
        <Alert color="teal" variant="light" icon={<IconCircleCheck />} title="No problems found" />
      )}
      {groups.map(([code, { severity, messages }]) => (
        <Alert
          key={code}
          color={severity === 'error' ? 'red' : 'yellow'}
          variant="light"
          icon={severity === 'error' ? <IconExclamationCircle /> : <IconAlertTriangle />}
          title={FINDING_TITLES[code]}
        >
          {messages.slice(0, MAX_LISTED).map((message, i) => (
            <Text key={i} size="xs">
              {message}
            </Text>
          ))}
          {messages.length > MAX_LISTED && (
            <Text size="xs" c="dimmed">
              And {plural(messages.length - MAX_LISTED, 'more path')}.
            </Text>
          )}
        </Alert>
      ))}
      {!job.reordered && (
        <Alert color="yellow" variant="light" icon={<IconAlertTriangle />} title="Cut order not optimized">
          <Text size="xs">
            Jobs with more than {formatCount(MAX_REORDERED_PATHS)} paths are cut copy by copy.
          </Text>
        </Alert>
      )}
      {artwork.warnings.length > 0 && (
        <Alert color="yellow" variant="light" icon={<IconAlertTriangle />} title="Artwork notes">
          {artwork.warnings.map((warning) => (
            <Text key={warning} size="xs">
              {warning}
            </Text>
          ))}
        </Alert>
      )}
    </Stack>
  )
}
