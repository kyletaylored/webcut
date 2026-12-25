import { Group, NumberInput, Stack, Switch, type NumberInputProps } from '@mantine/core'
import { useEffect, useState } from 'react'
import { editRecipe, useProject } from '../app/store'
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
