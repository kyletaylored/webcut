/** Builds the recipe changes behind the studio's editing buttons. */
import type { RecipePatch } from './commands'
import type { Polyline } from './geometry'
import { WEED_LAYER, type ArtworkEdit, type CutRecipe, type PassSettings } from './recipe'

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type NewEdit = Without<ArtworkEdit, 'id'>

/** An edit name that nothing in the recipe refers to, even after deletions. */
function nextEditId(recipe: CutRecipe): string {
  const used = [
    ...recipe.edits.map((edit) => edit.id),
    ...recipe.edits.flatMap((edit) => (edit.type === 'shape' ? [] : edit.paths)),
    ...recipe.layers.flatMap((layer) => layer.paths),
  ].filter((id) => id.startsWith('e'))
  return `e${Math.max(0, ...used.map((id) => Number(id.slice(1)))) + 1}`
}

function freeId(name: string, taken: readonly string[]): string {
  const base =
    name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '') ||
    'item'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

export function addEdit(recipe: CutRecipe, edit: NewEdit): { id: string; patch: RecipePatch } {
  const id = nextEditId(recipe)
  return { id, patch: { edits: [...recipe.edits, { ...edit, id } as ArtworkEdit] } }
}

export function updateEdit(recipe: CutRecipe, edit: ArtworkEdit): RecipePatch {
  return { edits: recipe.edits.map((other) => (other.id === edit.id ? edit : other)) }
}

/** Removes an edit, which brings back any paths it replaced. */
export function removeEdit(recipe: CutRecipe, id: string): RecipePatch {
  return {
    edits: recipe.edits.filter((edit) => edit.id !== id),
    layers: recipe.layers.map((layer) =>
      layer.paths.includes(id) ? { ...layer, paths: layer.paths.filter((path) => path !== id) } : layer,
    ),
  }
}

/** Moves paths to a layer. The first layer needs no list, since it takes the rest. */
export function assignLayer(
  recipe: CutRecipe,
  paths: readonly string[],
  layerId: string,
): RecipePatch {
  const moved = new Set(paths)
  return {
    layers: recipe.layers.map((layer, i) => {
      const kept = layer.paths.filter((path) => !moved.has(path))
      return { ...layer, paths: layer.id === layerId && i > 0 ? [...kept, ...moved] : kept }
    }),
  }
}

/** Adds a layer holding `paths`. Existing passes do not cut it until told to. */
export function addLayer(recipe: CutRecipe, name: string, paths: readonly string[]): RecipePatch {
  const id = freeId(name, [WEED_LAYER, ...recipe.layers.map((layer) => layer.id)])
  const layers = [...recipe.layers, { id, name, paths: [] }]
  return assignLayer({ ...recipe, layers }, paths, id)
}

export function removeLayer(recipe: CutRecipe, id: string): RecipePatch {
  return {
    layers: recipe.layers.filter((layer) => layer.id !== id),
    passes: recipe.passes.map((pass) => ({
      ...pass,
      layers: pass.layers.filter((layer) => layer !== id),
    })),
  }
}

const newPass = (recipe: CutRecipe, name: string, layers: string[]): PassSettings => ({
  id: freeId(name, recipe.passes.map((pass) => pass.id)),
  name,
  enabled: true,
  layers,
  mirror: false,
  bladeOffsetMm: null,
  note: '',
})

/** One pass for each layer in use, in layer order, with weeding last. */
export function splitIntoPasses(recipe: CutRecipe, artwork: readonly Polyline[]): RecipePatch {
  const used = new Set(artwork.map((line) => line.layer))
  const layers = recipe.layers.filter((layer) => used.has(layer.id))
  const passes: PassSettings[] = []
  layers.forEach((layer, i) => {
    const cut = i === layers.length - 1 ? [layer.id, WEED_LAYER] : [layer.id]
    passes.push(newPass({ ...recipe, passes }, layer.name, cut))
  })
  return { passes }
}

export function addPass(recipe: CutRecipe): RecipePatch {
  const pass = newPass(recipe, `Pass ${recipe.passes.length + 1}`, [recipe.layers[0]!.id])
  return { passes: [...recipe.passes, pass] }
}

export function updatePass(
  recipe: CutRecipe,
  id: string,
  change: Partial<Omit<PassSettings, 'id'>>,
): RecipePatch {
  return { passes: recipe.passes.map((pass) => (pass.id === id ? { ...pass, ...change } : pass)) }
}

/** Moves a pass earlier (-1) or later (1). */
export function movePass(recipe: CutRecipe, id: string, by: -1 | 1): RecipePatch {
  const passes = [...recipe.passes]
  const from = passes.findIndex((pass) => pass.id === id)
  const to = from + by
  if (from < 0 || to < 0 || to >= passes.length) return {}
  ;[passes[from], passes[to]] = [passes[to]!, passes[from]!]
  return { passes }
}

export function removePass(recipe: CutRecipe, id: string): RecipePatch {
  return { passes: recipe.passes.filter((pass) => pass.id !== id) }
}
