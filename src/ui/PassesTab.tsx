import { ActionIcon, Button, Checkbox, Group, Paper, Stack, Switch, Text, Tooltip } from '@mantine/core'
import { IconArrowDown, IconArrowUp, IconDownload, IconPlus, IconTrash } from '@tabler/icons-react'
import { downloadHpgl } from '../app/files'
import { editRecipe, studio, useArtwork, useJob, useProfile, useProject, useSelection } from '../app/store'
import {
  addLayer,
  addPass,
  movePass,
  removeLayer,
  removePass,
  splitIntoPasses,
  updatePass,
} from '../core/authoring'
import { WEED_LAYER, type PassSettings } from '../core/recipe'
import { NumberField, Section, TextField } from './fields'
import { plural } from './format'

export function PassesTab() {
  return (
    <>
      <LayersSection />
      <PassesSection />
    </>
  )
}

function LayersSection() {
  const { recipe } = useProject()
  const artwork = useArtwork()
  const selection = useSelection()
  const { layers } = recipe
  return (
    <Section title="Layers">
      {layers.map((layer) => {
        const lines = artwork.polylines.filter((line) => line.layer === layer.id)
        const ids = [...new Set(lines.flatMap((line) => line.id ?? []))]
        return (
          <Group key={layer.id} gap={6} wrap="nowrap">
            <div style={{ flex: 1 }}>
              <TextField
                label="Layer name"
                hideLabel
                value={layer.name}
                maxLength={60}
                onCommit={(name) =>
                  editRecipe('rename layer', {
                    layers: layers.map((other) => (other.id === layer.id ? { ...other, name } : other)),
                  })
                }
              />
            </div>
            <Button size="compact-xs" variant="subtle" disabled={ids.length === 0} onClick={() => studio.set({ selection: ids })}>
              {plural(lines.length, 'path')}
            </Button>
            <Tooltip label={layers.length === 1 ? 'A job needs one layer' : 'Remove layer. Its paths move to the first one.'}>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label={`Remove layer ${layer.name}`}
                disabled={layers.length === 1}
                onClick={() => editRecipe('remove layer', removeLayer(recipe, layer.id))}
              >
                <IconTrash size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        )
      })}
      <Button
        size="xs"
        variant="default"
        leftSection={<IconPlus size={16} />}
        disabled={selection.length === 0 || layers.length >= 16}
        onClick={() => editRecipe('new layer', addLayer(recipe, `Layer ${layers.length + 1}`, selection))}
      >
        New layer from selection
      </Button>
      <Text size="xs" c="dimmed">
        Select paths on the mat, then give them a layer of their own. Weeding cuts have a built-in layer.
      </Text>
    </Section>
  )
}

function PassesSection() {
  const { recipe } = useProject()
  const artwork = useArtwork()
  const { passes } = recipe
  if (passes.length === 0) {
    return (
      <Section title="Passes">
        <Text size="xs" c="dimmed">
          Everything is cut in one pass. Split the job to change force or speed between layers.
        </Text>
        <Button
          size="xs"
          variant="default"
          onClick={() => editRecipe('split into passes', splitIntoPasses(recipe, artwork.polylines))}
        >
          Split into passes
        </Button>
      </Section>
    )
  }
  return (
    <Section title="Passes, in cut order">
      {passes.map((pass, i) => (
        <PassCard key={pass.id} pass={pass} index={i} count={passes.length} />
      ))}
      <Group grow gap="xs">
        <Button
          size="xs"
          variant="default"
          leftSection={<IconPlus size={16} />}
          disabled={passes.length >= 16}
          onClick={() => editRecipe('add pass', addPass(recipe))}
        >
          Add pass
        </Button>
        <Button size="xs" variant="default" onClick={() => editRecipe('single pass', { passes: [] })}>
          Back to one pass
        </Button>
      </Group>
    </Section>
  )
}

function PassCard({ pass, index, count }: { pass: PassSettings; index: number; count: number }) {
  const { recipe } = useProject()
  const profile = useProfile()
  const job = useJob()
  const change = (label: string, patch: Partial<Omit<PassSettings, 'id'>>, mergeKey?: string) =>
    editRecipe(label, updatePass(recipe, pass.id, patch), mergeKey && `${pass.id}/${mergeKey}`)
  const layers = [...recipe.layers, { id: WEED_LAYER, name: 'Weeding' }]
  const jobOffset = recipe.blade.offsetMm ?? profile.blade.offsetMm
  const exportIndex = job.passes.findIndex(({ settings }) => settings.id === pass.id)

  return (
    <Paper withBorder p="xs" component="article" aria-label={`Pass ${index + 1}: ${pass.name}`}>
      <Stack gap="xs">
        <Group gap={6} wrap="nowrap">
          <Text size="sm" fw={600} className="mono">
            {index + 1}
          </Text>
          <div style={{ flex: 1 }}>
            <TextField label="Pass name" hideLabel value={pass.name} maxLength={60} onCommit={(name) => change('rename pass', { name })} />
          </div>
          <Switch
            size="xs"
            aria-label={`Cut pass ${index + 1}`}
            checked={pass.enabled}
            onChange={(event) => change('pass on or off', { enabled: event.currentTarget.checked })}
          />
        </Group>
        <Group gap="sm">
          {layers.map((layer) => (
            <Checkbox
              key={layer.id}
              size="xs"
              label={layer.name}
              checked={pass.layers.includes(layer.id)}
              onChange={(event) =>
                change('pass layers', {
                  layers: event.currentTarget.checked
                    ? [...pass.layers, layer.id]
                    : pass.layers.filter((id) => id !== layer.id),
                })
              }
            />
          ))}
        </Group>
        <TextField
          label="Operator note"
          placeholder="Force, speed, blade"
          multiline
          allowEmpty
          value={pass.note}
          maxLength={500}
          onCommit={(note) => change('pass note', { note })}
        />
        <Checkbox
          size="xs"
          label="Own blade offset"
          checked={pass.bladeOffsetMm !== null}
          onChange={(event) =>
            change('pass blade offset', { bladeOffsetMm: event.currentTarget.checked ? jobOffset : null })
          }
        />
        {pass.bladeOffsetMm !== null && (
          <NumberField
            label="Blade offset (mm)"
            value={pass.bladeOffsetMm}
            min={0}
            max={5}
            step={0.05}
            disabled={!recipe.blade.compensate}
            onCommit={(bladeOffsetMm) => change('pass blade offset', { bladeOffsetMm }, 'offset')}
          />
        )}
        <Checkbox
          size="xs"
          label="Mirror this pass"
          checked={pass.mirror}
          onChange={(event) => change('mirror pass', { mirror: event.currentTarget.checked })}
        />
        <Group gap={4} justify="flex-end">
          <Tooltip label="Export this pass">
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Export pass ${index + 1}`}
              disabled={exportIndex < 0}
              onClick={() => downloadHpgl({ pass: exportIndex })}
            >
              <IconDownload size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Cut earlier">
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Move pass ${index + 1} earlier`}
              disabled={index === 0}
              onClick={() => editRecipe('pass order', movePass(recipe, pass.id, -1))}
            >
              <IconArrowUp size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Cut later">
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Move pass ${index + 1} later`}
              disabled={index === count - 1}
              onClick={() => editRecipe('pass order', movePass(recipe, pass.id, 1))}
            >
              <IconArrowDown size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Remove pass">
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Remove pass ${index + 1}`}
              onClick={() => editRecipe('remove pass', removePass(recipe, pass.id))}
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Stack>
    </Paper>
  )
}
