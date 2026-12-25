import { describe, expect, it } from 'vitest'
import {
  addEdit,
  addLayer,
  addPass,
  assignLayer,
  movePass,
  removeEdit,
  removeLayer,
  removePass,
  splitIntoPasses,
  updateEdit,
  updatePass,
} from '../core/authoring'
import type { RecipePatch } from '../core/commands'
import { parseRecipe, WEED_LAYER, type CutRecipe } from '../core/recipe'
import { square } from './helpers'

/** Applies a patch the way the store does, which also checks the result is valid. */
const apply = (recipe: CutRecipe, patch: RecipePatch) => parseRecipe({ ...recipe, ...patch })
const outline = { type: 'outline' as const, paths: ['p0'], offsetMm: 2, keep: true }

describe('edits', () => {
  it('never reuses the id of an edit that others still refer to', () => {
    let recipe = apply(parseRecipe({}), addEdit(parseRecipe({}), outline).patch)
    const second = addEdit(recipe, { ...outline, paths: ['e1'] })
    expect(second.id).toBe('e2')
    recipe = apply(recipe, second.patch)
    recipe = apply(recipe, removeEdit(recipe, 'e1'))
    recipe = apply(recipe, removeEdit(recipe, 'e2'))
    expect(recipe.edits).toEqual([])
  })

  it('changes one edit in place', () => {
    const recipe = apply(parseRecipe({}), addEdit(parseRecipe({}), outline).patch)
    const patch = updateEdit(recipe, { ...outline, id: 'e1', paths: ['p0'], offsetMm: 5 })
    expect(apply(recipe, patch).edits[0]).toMatchObject({ id: 'e1', offsetMm: 5 })
  })

  it('takes a removed edit off its layer', () => {
    let recipe = apply(parseRecipe({}), addEdit(parseRecipe({}), outline).patch)
    recipe = apply(recipe, addLayer(recipe, 'Border', ['e1']))
    recipe = apply(recipe, removeEdit(recipe, 'e1'))
    expect(recipe.layers[1]!.paths).toEqual([])
  })
})

describe('layers', () => {
  const base = parseRecipe({})
  const two = apply(base, addLayer(base, 'Outer border', ['p1', 'p2']))

  it('names them after their title, avoiding the weeding layer', () => {
    expect(two.layers[1]).toEqual({ id: 'outer-border', name: 'Outer border', paths: ['p1', 'p2'] })
    const again = apply(two, addLayer(two, 'Outer border', []))
    expect(again.layers[2]!.id).toBe('outer-border-2')
    expect(apply(base, addLayer(base, 'Weeding', [])).layers[1]!.id).not.toBe(WEED_LAYER)
  })

  it('keeps a path on one layer only', () => {
    const three = apply(two, addLayer(two, 'Third', ['p1']))
    expect(three.layers.map((layer) => layer.paths)).toEqual([[], ['p2'], ['p1']])
    const back = apply(three, assignLayer(three, ['p1', 'p2'], three.layers[0]!.id))
    expect(back.layers.map((layer) => layer.paths)).toEqual([[], [], []])
  })

  it('removes a layer from the passes that cut it', () => {
    let recipe = apply(two, addPass(two))
    recipe = apply(recipe, updatePass(recipe, recipe.passes[0]!.id, { layers: ['outer-border'] }))
    recipe = apply(recipe, removeLayer(recipe, 'outer-border'))
    expect(recipe.passes[0]!.layers).toEqual([])
  })
})

describe('passes', () => {
  const base = parseRecipe({})
  const layered = apply(base, addLayer(base, 'Border', ['p1']))
  const first = layered.layers[0]!.id
  const artwork = [
    { ...square(10), id: 'p0', layer: first },
    { ...square(20), id: 'p1', layer: 'border' },
  ]
  const split = apply(layered, splitIntoPasses(layered, artwork))

  it('makes one for each layer in use, with weeding in the last', () => {
    expect(split.passes.map((pass) => pass.layers)).toEqual([[first], ['border', WEED_LAYER]])
    const oneUsed = apply(layered, splitIntoPasses(layered, artwork.slice(0, 1)))
    expect(oneUsed.passes.map((pass) => pass.layers)).toEqual([[first, WEED_LAYER]])
  })

  it('reorders within bounds and removes', () => {
    const [a, b] = split.passes.map((pass) => pass.id) as [string, string]
    expect(apply(split, movePass(split, b, -1)).passes.map((pass) => pass.id)).toEqual([b, a])
    expect(movePass(split, a, -1)).toEqual({})
    expect(movePass(split, b, 1)).toEqual({})
    expect(apply(split, removePass(split, a)).passes.map((pass) => pass.id)).toEqual([b])
  })
})
