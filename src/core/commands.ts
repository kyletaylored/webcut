/** Serializable project edits, and the undo history built from them. */
import { sourceSchema, type ArtworkSource, type Project, type RasterSource } from './project'
import { parseRecipe, ValidationError, type CutRecipe, type WeedingSettings } from './recipe'

export interface RecipePatch {
  readonly transform?: Partial<CutRecipe['transform']>
  readonly placement?: Partial<CutRecipe['placement']>
  readonly grid?: Partial<CutRecipe['grid']>
  readonly weedBox?: Partial<WeedingSettings['box']>
  readonly weedLines?: Partial<WeedingSettings['lines']>
  readonly blade?: Partial<CutRecipe['blade']>
  readonly optimize?: Partial<CutRecipe['optimize']>
  readonly import?: Partial<CutRecipe['import']>
  readonly nest?: Partial<CutRecipe['nest']>
  /** These lists are replaced as a whole. */
  readonly edits?: CutRecipe['edits']
  readonly layers?: CutRecipe['layers']
  readonly passes?: CutRecipe['passes']
}

export type Command =
  | { readonly type: 'rename'; readonly name: string }
  | { readonly type: 'edit-recipe'; readonly label: string; readonly patch: RecipePatch }
  /** Changes how a bitmap is traced, without importing it again. */
  | {
      readonly type: 'edit-raster'
      readonly label: string
      readonly patch: Partial<Pick<RasterSource, 'widthMm' | 'threshold' | 'holes' | 'minAreaMm2'>>
    }
  | {
      readonly type: 'set-profile'
      readonly profileId: string
      /** The roll to assume on the new machine, when the old one no longer applies. */
      readonly rollWidthMm?: number
    }
  | { readonly type: 'set-roll-width'; readonly rollWidthMm: number }
  /** Swaps the artwork and starts its layout afresh. Blade settings stay. */
  | {
      readonly type: 'load-artwork'
      readonly source: ArtworkSource
      readonly name?: string
      readonly layout?: RecipePatch
    }
  | { readonly type: 'open-project'; readonly project: Project }

/** Applies a patch without validating it. Untouched sections keep their identity. */
export function patchRecipe(recipe: CutRecipe, patch: RecipePatch): CutRecipe {
  const merge = <T extends object>(base: T, change: Partial<T> | undefined): T =>
    change ? { ...base, ...change } : base
  return {
    ...recipe,
    transform: merge(recipe.transform, patch.transform),
    placement: merge(recipe.placement, patch.placement),
    grid: merge(recipe.grid, patch.grid),
    weeding:
      patch.weedBox || patch.weedLines
        ? {
            box: merge(recipe.weeding.box, patch.weedBox),
            lines: merge(recipe.weeding.lines, patch.weedLines),
          }
        : recipe.weeding,
    blade: merge(recipe.blade, patch.blade),
    optimize: merge(recipe.optimize, patch.optimize),
    import: merge(recipe.import, patch.import),
    nest: merge(recipe.nest, patch.nest),
    edits: patch.edits ?? recipe.edits,
    layers: patch.layers ?? recipe.layers,
    passes: patch.passes ?? recipe.passes,
  }
}

/** Returns the edited project. Throws ValidationError when a value is not allowed. */
export function applyCommand(project: Project, command: Command): Project {
  const withRecipe = (recipe: CutRecipe): Project => {
    parseRecipe(recipe)
    return { ...project, recipe }
  }
  switch (command.type) {
    case 'rename':
      return withRecipe({ ...project.recipe, name: command.name })
    case 'edit-recipe':
      return withRecipe(patchRecipe(project.recipe, command.patch))
    case 'edit-raster': {
      if (project.source.kind !== 'raster') return project
      const result = sourceSchema.safeParse({ ...project.source, ...command.patch })
      if (result.success) return { ...project, source: result.data }
      throw new ValidationError('image settings', result.error.issues.map((issue) => issue.message))
    }
    case 'set-profile':
      return {
        ...withRecipe({ ...project.recipe, profileId: command.profileId }),
        rollWidthMm: command.rollWidthMm ?? project.rollWidthMm,
      }
    case 'set-roll-width':
      return { ...project, rollWidthMm: command.rollWidthMm }
    case 'load-artwork': {
      const fresh = parseRecipe({})
      const { transform, grid, weeding, placement, edits, nest, layers, passes } = fresh
      const base = {
        ...project.recipe,
        name: command.name ?? project.recipe.name,
        transform,
        grid,
        weeding,
        placement,
        edits,
        nest,
        layers,
        passes,
      }
      return { ...withRecipe(patchRecipe(base, command.layout ?? {})), source: command.source }
    }
    case 'open-project':
      return command.project
  }
}

export function describeCommand(command: Command): string {
  switch (command.type) {
    case 'rename':
      return 'rename'
    case 'edit-recipe':
    case 'edit-raster':
      return command.label
    case 'set-profile':
      return 'change machine'
    case 'set-roll-width':
      return 'roll width'
    case 'load-artwork':
      return 'load artwork'
    case 'open-project':
      return 'open project'
  }
}

interface HistoryStep {
  /** The project on the other side of this step. */
  readonly project: Project
  readonly label: string
}

export interface History {
  readonly past: readonly HistoryStep[]
  readonly present: Project
  readonly future: readonly HistoryStep[]
}

export const MAX_HISTORY = 200

export function createHistory(present: Project): History {
  return { past: [], present, future: [] }
}

/**
 * Applies a command as one undo step. With `merge`, it joins the previous step,
 * so typing a number or holding an arrow undoes in one go.
 */
export function runCommand(history: History, command: Command, merge = false): History {
  const present = applyCommand(history.present, command)
  const step = { project: history.present, label: describeCommand(command) }
  const joins = merge && history.past.length > 0 && history.future.length === 0
  return {
    past: joins ? history.past : [...history.past, step].slice(-MAX_HISTORY),
    present,
    future: [],
  }
}

export function undo(history: History): History {
  const step = history.past[history.past.length - 1]
  if (!step) return history
  return {
    past: history.past.slice(0, -1),
    present: step.project,
    future: [{ project: history.present, label: step.label }, ...history.future],
  }
}

export function redo(history: History): History {
  const [step, ...future] = history.future
  if (!step) return history
  return {
    past: [...history.past, { project: history.present, label: step.label }],
    present: step.project,
    future,
  }
}
