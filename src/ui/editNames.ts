/** What the interface calls each edit. */
import type { ArtworkEdit } from '../core/recipe'
import { plural } from './format'

const COMBINE_NAMES = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' } as const

function kindName(edit: ArtworkEdit): string {
  if (edit.type === 'boolean') return COMBINE_NAMES[edit.op]
  if (edit.type === 'outline') return 'Outline'
  return edit.shape === 'ellipse' ? 'Circle' : 'Rectangle'
}

/** A name that tells an edit apart from others of its kind, such as "Circle 2". */
export function editName(edits: readonly ArtworkEdit[], edit: ArtworkEdit): string {
  const name = kindName(edit)
  const alike = edits.filter((other) => kindName(other) === name)
  return alike.length > 1 ? `${name} ${alike.findIndex(({ id }) => id === edit.id) + 1}` : name
}

const mm = (value: number) => Number(value.toFixed(1))

export function editSummary(edit: ArtworkEdit): string {
  if (edit.type === 'boolean') return plural(edit.paths.length, 'item')
  if (edit.type === 'shape') return `${mm(edit.widthMm)} × ${mm(edit.heightMm)} mm`
  const around = edit.paths.length === 0 ? 'everything' : plural(edit.paths.length, 'item')
  return `${mm(edit.offsetMm)} mm around ${around}`
}
