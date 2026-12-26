import {
  ActionIcon,
  Button,
  Collapse,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import {
  IconBorderCorners,
  IconChevronRight,
  IconCircle,
  IconBoxMultiple1,
  IconGridDots,
  IconLayersIntersect2,
  IconLayersSubtract,
  IconLayersUnion,
  IconPhoto,
  IconRectangle,
  IconTrash,
  type Icon,
} from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import {
  addShape,
  changeEdit,
  combineSelection,
  editImage,
  editRecipe,
  outlineSelection,
  removeEdit,
  selectAll,
  setIsolated,
  studio,
  useArtwork,
  useProject,
  useSelection,
  useSource,
  useStudio,
} from '../app/store'
import { assignLayer } from '../core/authoring'
import type { RasterSource } from '../core/project'
import { copyCount, type ArtworkEdit } from '../core/recipe'
import { editName, editSummary } from './editNames'
import { NumberField, Section } from './fields'
import { plural } from './format'
import { wrapDegrees } from './transformMath'

export function EditTab() {
  const { source } = useProject()
  return (
    <>
      <CopiesNote />
      <EditsPanel />
      <SelectionSection />
      {source.kind === 'raster' && <ImageSection source={source} />}
    </>
  )
}

/** Says that edits reach every copy, and offers to show only one. */
function CopiesNote() {
  const copies = copyCount(useProject().recipe)
  const isolated = useStudio((s) => s.isolated)
  if (copies === 1 && !isolated) return null
  return (
    <div className="inspector-section">
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Text size="xs" c="dimmed">
          {copies === 1
            ? 'Showing only the artwork.'
            : isolated
              ? `Showing 1 of ${copies} copies. Your edits apply to all of them.`
              : `Edits apply to all ${copies} copies.`}
        </Text>
        <Button
          flex="none"
          size="compact-xs"
          variant="light"
          leftSection={isolated ? <IconGridDots size={14} /> : <IconBoxMultiple1 size={14} />}
          onClick={() => setIsolated(!isolated)}
        >
          {isolated ? 'Show whole job' : 'Show one copy'}
        </Button>
      </Group>
    </div>
  )
}

function EditsPanel() {
  const { recipe, source } = useProject()
  const imported = useSource()
  const selection = useSelection()
  const isolated = useStudio((s) => s.isolated)
  const newestFirst = recipe.edits.toReversed()
  return (
    <Section title="Edits">
      <Group grow gap={6} wrap="nowrap">
        <Button size="xs" px={4} variant="default" leftSection={<IconCircle size={16} />} onClick={() => addShape('ellipse')}>
          Circle
        </Button>
        <Button size="xs" px={4} variant="default" leftSection={<IconRectangle size={16} />} onClick={() => addShape('rect')}>
          Rectangle
        </Button>
        <Tooltip label={selection.length === 0 ? 'Adds a border around everything' : 'Adds a border around the selection'}>
          <Button size="xs" px={4} variant="default" leftSection={<IconBorderCorners size={16} />} onClick={() => outlineSelection()}>
            Outline
          </Button>
        </Tooltip>
      </Group>
      <ul className="edit-list" aria-label="Edits, newest first">
        {newestFirst.map((edit) => (
          <EditRow key={edit.id} edit={edit} />
        ))}
        <li className="edit-row source">
          <div className="edit-head">
            <IconPhoto size={16} aria-hidden />
            <span className="edit-name">
              <span>{'fileName' in source ? source.fileName : 'Test pattern'}</span>
              <span className="edit-summary">Imported, {plural(imported.polylines.length, 'path')}</span>
            </span>
          </div>
        </li>
      </ul>
      <Text size="xs" c="dimmed">
        {recipe.edits.length === 0
          ? 'What you add is listed here, on top of the imported artwork, which never changes.'
          : recipe.nest.enabled && !isolated
            ? 'Newest on top. Auto-nest turns the copies, so show one copy to drag a shape.'
            : 'Newest on top. Unfold an edit for its settings, or drag a shape on the mat.'}
      </Text>
    </Section>
  )
}

const EDIT_ICONS = { union: IconLayersUnion, subtract: IconLayersSubtract, intersect: IconLayersIntersect2, ellipse: IconCircle, rect: IconRectangle, outline: IconBorderCorners }

function editIcon(edit: ArtworkEdit): Icon {
  if (edit.type === 'outline') return EDIT_ICONS.outline
  return EDIT_ICONS[edit.type === 'boolean' ? edit.op : edit.shape]
}

function EditRow({ edit }: { edit: ArtworkEdit }) {
  const { edits } = useProject().recipe
  const artwork = useArtwork()
  // The whole selection, since a shape that a later edit used up can still be picked here.
  const selected = useStudio((s) => s.selection.includes(edit.id))
  const open = useStudio((s) => s.openEdits.includes(edit.id))
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'nearest' })
  }, [selected, open])

  const name = editName(edits, edit)
  const Glyph = editIcon(edit)
  const cut = artwork.polylines.some((line) => line.id === edit.id)
  const user = edits.find((other) => other.type !== 'shape' && other.paths.includes(edit.id))
  const summary = cut ? editSummary(edit) : user ? `Used in ${editName(edits, user)}` : 'Nothing to cut'
  const toggle = () => {
    const { openEdits } = studio.get()
    studio.set({ openEdits: open ? openEdits.filter((id) => id !== edit.id) : [...openEdits, edit.id] })
  }
  return (
    <li ref={row} className="edit-row" data-selected={selected || undefined}>
      <div className="edit-head">
        <ActionIcon size="sm" variant="subtle" color="gray" aria-label={`Settings of ${name}`} aria-expanded={open} onClick={toggle}>
          <IconChevronRight size={16} className="edit-chevron" data-open={open || undefined} />
        </ActionIcon>
        <Glyph size={16} aria-hidden />
        <UnstyledButton
          className="edit-name"
          aria-pressed={selected}
          onClick={() => studio.set({ selection: [edit.id] })}
          onDoubleClick={toggle}
        >
          <span>{name}</span>
          <span className="edit-summary">{summary}</span>
        </UnstyledButton>
        <Tooltip label="Remove this edit">
          <ActionIcon size="sm" variant="subtle" color="gray" aria-label={`Remove ${name}`} onClick={() => removeEdit(edit.id)}>
            <IconTrash size={15} />
          </ActionIcon>
        </Tooltip>
      </div>
      <Collapse expanded={open} transitionDuration={120}>
        <div className="edit-settings">
          <EditSettings edit={edit} />
        </div>
      </Collapse>
    </li>
  )
}

function EditSettings({ edit }: { edit: ArtworkEdit }) {
  const { edits } = useProject().recipe
  if (edit.type === 'outline') {
    return (
      <Stack gap="xs">
        <NumberField
          label="Border (mm)"
          value={edit.offsetMm}
          min={0}
          max={100}
          step={0.5}
          onCommit={(offsetMm) => changeEdit({ ...edit, offsetMm }, 'offset')}
        />
        <Switch
          size="xs"
          label="Also cut what it goes around"
          checked={edit.keep}
          onChange={(event) => changeEdit({ ...edit, keep: event.currentTarget.checked }, 'keep')}
        />
      </Stack>
    )
  }
  if (edit.type === 'boolean') {
    const parts = edits.filter(({ id }) => edit.paths.includes(id))
    return (
      <Stack gap="xs">
        <SegmentedControl
          size="xs"
          fullWidth
          aria-label="How to combine"
          data={[
            { value: 'union', label: 'Union' },
            { value: 'subtract', label: 'Subtract' },
            { value: 'intersect', label: 'Intersect' },
          ]}
          value={edit.op}
          onChange={(op) => changeEdit({ ...edit, op: op as typeof edit.op }, 'op')}
        />
        {parts.length > 0 && (
          <Group gap={4}>
            <Text size="xs" c="dimmed">
              Made with
            </Text>
            {parts.map((part) => (
              <Button key={part.id} size="compact-xs" variant="default" onClick={() => studio.set({ selection: [part.id] })}>
                {editName(edits, part)}
              </Button>
            ))}
          </Group>
        )}
      </Stack>
    )
  }
  return (
    <SimpleGrid cols={2} spacing="xs" verticalSpacing={6}>
      <NumberField label="Width (mm)" value={edit.widthMm} min={0.1} max={10_000} onCommit={(widthMm) => changeEdit({ ...edit, widthMm }, 'width')} />
      <NumberField label="Height (mm)" value={edit.heightMm} min={0.1} max={10_000} onCommit={(heightMm) => changeEdit({ ...edit, heightMm }, 'height')} />
      <NumberField label="Right of middle" value={edit.rightMm} min={-10_000} max={10_000} onCommit={(rightMm) => changeEdit({ ...edit, rightMm }, 'right')} />
      <NumberField label="Above middle" value={edit.upMm} min={-10_000} max={10_000} onCommit={(upMm) => changeEdit({ ...edit, upMm }, 'up')} />
      <NumberField label="Rotation (°)" value={edit.rotateDeg} min={-360} max={360} onCommit={(degrees) => changeEdit({ ...edit, rotateDeg: wrapDegrees(degrees) }, 'turn')} />
      {edit.shape === 'rect' && (
        <NumberField label="Corner radius" value={edit.cornerMm} min={0} max={5000} onCommit={(cornerMm) => changeEdit({ ...edit, cornerMm }, 'corner')} />
      )}
    </SimpleGrid>
  )
}

function ImageSection({ source }: { source: RasterSource }) {
  const [threshold, setThreshold] = useState<number | null>(null)
  return (
    <Section title="Image">
      <Group grow gap="xs">
        <NumberField
          label="Image width (mm)"
          value={source.widthMm}
          min={1}
          max={10_000}
          onCommit={(widthMm) => editImage('image width', { widthMm }, 'image-width')}
        />
        <NumberField
          label="Ignore specks (mm²)"
          value={source.minAreaMm2}
          min={0}
          max={10_000}
          onCommit={(minAreaMm2) => editImage('speck size', { minAreaMm2 }, 'specks')}
        />
      </Group>
      <div>
        <Text size="sm" fw={500}>
          Edge detection
        </Text>
        <Slider
          size="sm"
          min={2}
          max={98}
          value={threshold ?? Math.round(source.threshold * 100)}
          label={(value) => `${value}%`}
          thumbLabel="Edge detection"
          onChange={setThreshold}
          onChangeEnd={(value) => {
            setThreshold(null)
            editImage('edge detection', { threshold: value / 100 })
          }}
        />
        <Text size="xs" c="dimmed" mt={4}>
          Lower follows faint edges. Higher keeps only solid areas.
        </Text>
      </div>
      <Switch
        label="Cut holes inside the subject"
        checked={source.holes}
        onChange={(event) => editImage('image holes', { holes: event.currentTarget.checked })}
      />
    </Section>
  )
}

function SelectionSection() {
  const { recipe } = useProject()
  const artwork = useArtwork()
  const selection = useSelection()
  const picked = artwork.polylines.filter((line) => line.id && selection.includes(line.id))
  const canCombine = selection.length >= 2 && picked.every((line) => line.closed)
  const layers = new Set(picked.map((line) => line.layer))

  return (
    <Section title="Selection">
      <Group justify="space-between" gap="xs">
        <Text size="xs" c="dimmed" role="status">
          {selection.length === 0 ? 'Nothing selected' : `${plural(selection.length, 'item')} selected`}
        </Text>
        <Group gap={4}>
          <Button size="compact-xs" variant="subtle" onClick={selectAll}>
            Select all
          </Button>
          <Button
            size="compact-xs"
            variant="subtle"
            disabled={selection.length === 0}
            onClick={() => studio.set({ selection: [] })}
          >
            Clear
          </Button>
        </Group>
      </Group>
      <SimpleGrid cols={3} spacing={6}>
        <Button size="xs" px={4} variant="default" disabled={!canCombine} leftSection={<IconLayersUnion size={16} />} onClick={() => combineSelection('union')}>
          Union
        </Button>
        <Button size="xs" px={4} variant="default" disabled={!canCombine} leftSection={<IconLayersSubtract size={16} />} onClick={() => combineSelection('subtract')}>
          Subtract
        </Button>
        <Button size="xs" px={4} variant="default" disabled={!canCombine} leftSection={<IconLayersIntersect2 size={16} />} onClick={() => combineSelection('intersect')}>
          Intersect
        </Button>
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        {selection.length >= 2 && !canCombine
          ? 'Only closed paths can be combined.'
          : 'Click a path on the mat, then Shift-click others. The first is the one that others are added to or cut from.'}
      </Text>
      {recipe.layers.length > 1 && (
        <Select
          label="Layer"
          placeholder={selection.length === 0 ? 'Select paths first' : 'Several layers'}
          disabled={selection.length === 0}
          data={recipe.layers.map(({ id, name }) => ({ value: id, label: name }))}
          value={layers.size === 1 ? [...layers][0]! : null}
          onChange={(id) => id && editRecipe('change layer', assignLayer(recipe, selection, id))}
        />
      )}
    </Section>
  )
}
