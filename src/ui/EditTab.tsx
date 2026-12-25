import { ActionIcon, Button, Group, Paper, Select, SimpleGrid, Slider, Stack, Switch, Text, Tooltip } from '@mantine/core'
import {
  IconBorderCorners,
  IconCircle,
  IconLayersIntersect2,
  IconLayersSubtract,
  IconLayersUnion,
  IconRectangle,
  IconTrash,
} from '@tabler/icons-react'
import { useState } from 'react'
import {
  addShape,
  changeEdit,
  combineSelection,
  editImage,
  editRecipe,
  outlineSelection,
  removeEdit,
  studio,
  useArtwork,
  useProject,
  useSelection,
} from '../app/store'
import { assignLayer } from '../core/authoring'
import type { RasterSource } from '../core/project'
import type { ArtworkEdit } from '../core/recipe'
import { NumberField, Section } from './fields'
import { plural } from './format'

export function EditTab() {
  const { recipe, source } = useProject()
  return (
    <>
      {source.kind === 'raster' && <ImageSection source={source} />}
      <SelectionSection />
      <Section title="Add a shape">
        <Group grow gap="xs">
          <Button size="xs" variant="default" leftSection={<IconCircle size={16} />} onClick={() => addShape('ellipse')}>
            Circle
          </Button>
          <Button size="xs" variant="default" leftSection={<IconRectangle size={16} />} onClick={() => addShape('rect')}>
            Rectangle
          </Button>
        </Group>
        <Text size="xs" c="dimmed">
          Subtract a shape from your artwork to make a cutout, such as a hanging hole.
        </Text>
      </Section>
      <Section title="Edits">
        {recipe.edits.length === 0 && (
          <Text size="xs" c="dimmed">
            None yet. The imported artwork is never changed, so any edit can be removed later.
          </Text>
        )}
        {recipe.edits.map((edit) => (
          <EditCard key={edit.id} edit={edit} />
        ))}
      </Section>
    </>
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
  const [offsetMm, setOffsetMm] = useState(2)
  const picked = artwork.polylines.filter((line) => line.id && selection.includes(line.id))
  const canCombine = selection.length >= 2 && picked.every((line) => line.closed)
  const layers = new Set(picked.map((line) => line.layer))
  const all = [...new Set(artwork.polylines.flatMap((line) => line.id ?? []))]

  return (
    <Section title="Selection">
      <Group justify="space-between" gap="xs">
        <Text size="xs" c="dimmed" role="status">
          {selection.length === 0 ? 'Nothing selected' : `${plural(selection.length, 'item')} selected`}
        </Text>
        <Group gap={4}>
          <Button size="compact-xs" variant="subtle" onClick={() => studio.set({ selection: all })}>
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
      <Group gap="xs" align="end" wrap="nowrap">
        <NumberField label="Border (mm)" value={offsetMm} min={0} max={100} step={0.5} onCommit={setOffsetMm} />
        <Button flex="none" variant="default" leftSection={<IconBorderCorners size={16} />} onClick={() => outlineSelection(offsetMm)}>
          {selection.length === 0 ? 'Outline all' : 'Outline selected'}
        </Button>
      </Group>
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

const COMBINE_NAMES = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' } as const

function describeEdit(edit: ArtworkEdit): string {
  switch (edit.type) {
    case 'boolean':
      return `${COMBINE_NAMES[edit.op]} of ${edit.paths.length} items`
    case 'outline':
      return edit.paths.length === 0 ? 'Outline of everything' : `Outline of ${plural(edit.paths.length, 'item')}`
    case 'shape':
      return edit.shape === 'ellipse' ? 'Circle' : 'Rectangle'
  }
}

function EditCard({ edit }: { edit: ArtworkEdit }) {
  const selected = useSelection().includes(edit.id)
  const name = describeEdit(edit)
  return (
    <Paper withBorder p="xs" component="article" aria-label={name}>
      <Group justify="space-between" wrap="nowrap" mb={edit.type === 'boolean' ? 0 : 6}>
        <Tooltip label="Select on the mat">
          <Button
            size="compact-sm"
            variant={selected ? 'light' : 'subtle'}
            color={selected ? 'cyan' : 'gray'}
            onClick={() => studio.set({ selection: [edit.id] })}
          >
            {name}
          </Button>
        </Tooltip>
        <Tooltip label="Remove this edit">
          <ActionIcon variant="subtle" color="gray" aria-label={`Remove ${name}`} onClick={() => removeEdit(edit.id)}>
            <IconTrash size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>
      {edit.type === 'outline' && (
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
      )}
      {edit.type === 'shape' && (
        <SimpleGrid cols={2} spacing="xs" verticalSpacing={6}>
          <NumberField label="Width (mm)" value={edit.widthMm} min={0.1} max={10_000} onCommit={(widthMm) => changeEdit({ ...edit, widthMm }, 'width')} />
          <NumberField label="Height (mm)" value={edit.heightMm} min={0.1} max={10_000} onCommit={(heightMm) => changeEdit({ ...edit, heightMm }, 'height')} />
          <NumberField label="Right of middle" value={edit.rightMm} min={-10_000} max={10_000} onCommit={(rightMm) => changeEdit({ ...edit, rightMm }, 'right')} />
          <NumberField label="Above middle" value={edit.upMm} min={-10_000} max={10_000} onCommit={(upMm) => changeEdit({ ...edit, upMm }, 'up')} />
          {edit.shape === 'rect' && (
            <NumberField label="Corner radius" value={edit.cornerMm} min={0} max={5000} onCommit={(cornerMm) => changeEdit({ ...edit, cornerMm }, 'corner')} />
          )}
        </SimpleGrid>
      )}
    </Paper>
  )
}
