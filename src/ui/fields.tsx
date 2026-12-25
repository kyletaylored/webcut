import {
  Checkbox,
  Group,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  type NumberInputProps,
} from '@mantine/core'
import { useEffect, useState, type ReactNode } from 'react'
import { editNest, editRecipe, useProject } from '../app/store'
import { MAX_COPIES } from '../core/recipe'

type NumberFieldProps = Omit<NumberInputProps, 'value' | 'onChange' | 'min' | 'max'> & {
  value: number
  min: number
  max: number
  onCommit: (value: number) => void
}

/**
 * A number input that applies valid values as they are typed, and leaves
 * half-typed ones alone until the field loses focus.
 */
export function NumberField({ value, min, max, onCommit, onBlur, ...rest }: NumberFieldProps) {
  const shown = Number(value.toFixed(4))
  const [draft, setDraft] = useState<number | string | null>(null)
  useEffect(() => setDraft(null), [shown])
  return (
    <NumberInput
      {...rest}
      min={min}
      max={max}
      clampBehavior="none"
      value={draft ?? shown}
      onChange={(next) => {
        setDraft(next)
        if (typeof next === 'number' && next >= min && next <= max && next !== shown) onCommit(next)
      }}
      onBlur={(event) => {
        if (typeof draft === 'number') {
          const allowed = Math.min(max, Math.max(min, draft))
          if (allowed !== shown) onCommit(allowed)
        }
        setDraft(null)
        onBlur?.(event)
      }}
    />
  )
}

export function GridFields() {
  const { grid } = useProject().recipe
  return (
    <Stack gap="xs">
      <Group grow gap="xs">
        <NumberField
          label="Rows"
          value={grid.rows}
          min={1}
          max={Math.min(1000, Math.floor(MAX_COPIES / grid.columns))}
          allowDecimal={false}
          onCommit={(rows) => editRecipe('copies', { grid: { rows } }, 'rows')}
        />
        <NumberField
          label="Columns"
          value={grid.columns}
          min={1}
          max={Math.min(1000, Math.floor(MAX_COPIES / grid.rows))}
          allowDecimal={false}
          onCommit={(columns) => editRecipe('copies', { grid: { columns } }, 'columns')}
        />
      </Group>
      <Group grow gap="xs">
        <NumberField
          label="Row gap (mm)"
          value={grid.gapYMm}
          min={0}
          max={1000}
          onCommit={(gapYMm) => editRecipe('copy spacing', { grid: { gapYMm } }, 'gapY')}
        />
        <NumberField
          label="Column gap (mm)"
          value={grid.gapXMm}
          min={0}
          max={1000}
          onCommit={(gapXMm) => editRecipe('copy spacing', { grid: { gapXMm } }, 'gapX')}
        />
      </Group>
    </Stack>
  )
}

export function MirrorSwitch() {
  const { mirrorX } = useProject().recipe.transform
  return (
    <Switch
      label="Mirror X"
      description="For heat-transfer media, which is cut from the back"
      checked={mirrorX}
      onChange={(event) =>
        editRecipe('mirror', { transform: { mirrorX: event.currentTarget.checked } })
      }
    />
  )
}

interface TextFieldProps {
  label: string
  value: string
  maxLength: number
  placeholder?: string
  /** Shows a box that grows with its text. */
  multiline?: boolean
  /** Without this, clearing the field restores the old text. */
  allowEmpty?: boolean
  hideLabel?: boolean
  onCommit: (value: string) => void
}

/** A text input that applies its value when it loses focus. */
export function TextField({ label, value, multiline, allowEmpty, hideLabel, onCommit, ...rest }: TextFieldProps) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const props = {
    ...rest,
    ...(hideLabel ? { 'aria-label': label } : { label }),
    value: draft,
    onChange: (event: { currentTarget: { value: string } }) => setDraft(event.currentTarget.value),
    onBlur: () => {
      const next = draft.trim()
      if (next === value || (next === '' && !allowEmpty)) setDraft(value)
      else onCommit(next)
    },
  }
  return multiline ? <Textarea {...props} autosize minRows={2} maxRows={6} /> : <TextInput {...props} />
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="inspector-section">
      <Text component="h2" size="sm" fw={600} mb="xs">
        {title}
      </Text>
      <Stack gap="xs">{children}</Stack>
    </section>
  )
}

export function NestFields() {
  const { nest } = useProject().recipe
  return (
    <Stack gap="xs">
      <Group grow gap="xs">
        <NumberField
          label="Copies"
          value={nest.copies}
          min={1}
          max={500}
          allowDecimal={false}
          onCommit={(copies) => editNest('copies', { copies }, 'nest-copies')}
        />
        <NumberField
          label="Spacing (mm)"
          value={nest.spacingMm}
          min={0}
          max={500}
          onCommit={(spacingMm) => editNest('nest spacing', { spacingMm }, 'nest-spacing')}
        />
      </Group>
      <Select
        label="Pack by"
        data={[
          { value: 'contour', label: 'True outline' },
          { value: 'box', label: 'Bounding box' },
        ]}
        value={nest.method}
        onChange={(method) => method && editNest('nest method', { method: method as 'contour' | 'box' })}
      />
      <Checkbox
        size="xs"
        label="Turn pieces in 90° steps"
        checked={nest.rotate}
        onChange={(event) => editNest('nest turning', { rotate: event.currentTarget.checked })}
      />
      <Checkbox
        size="xs"
        label="Place separate shapes on their own"
        checked={nest.separateParts}
        onChange={(event) => editNest('nest parts', { separateParts: event.currentTarget.checked })}
      />
      <Checkbox
        size="xs"
        label="Stop at the end of a sheet"
        checked={nest.sheetLengthMm !== null}
        onChange={(event) =>
          editNest('sheet length', { sheetLengthMm: event.currentTarget.checked ? 600 : null })
        }
      />
      {nest.sheetLengthMm !== null && (
        <NumberField
          label="Sheet length from the origin (mm)"
          value={nest.sheetLengthMm}
          min={1}
          max={100_000}
          onCommit={(sheetLengthMm) => editNest('sheet length', { sheetLengthMm }, 'nest-sheet')}
        />
      )}
    </Stack>
  )
}
