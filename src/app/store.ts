/** Studio state: the project with its undo history, machine settings and view options. */
import {
  applyCommand,
  createHistory,
  patchRecipe,
  redo,
  runCommand,
  undo,
  type Command,
  type History,
  type RecipePatch,
} from '../core/commands'
import {
  addEdit,
  removeEdit as removeEditPatch,
  updateEdit as updateEditPatch,
  type NewEdit,
} from '../core/authoring'
import type { ShapeEdit } from '../core/edits'
import type { BooleanOp } from '../core/booleanOps'
import { estimateStreamSeconds } from '../core/diagnostics'
import { computeBounds } from '../core/geometry'
import type { CutJob } from '../core/pipeline'
import {
  buildProjectJob,
  canReorder,
  countJobPoints,
  createProject,
  editArtwork,
  loadArtwork,
  MAX_JOB_POINTS,
  parseProject,
  PROJECT_EXTENSION,
  type Artwork,
  type Project,
  type RasterSource,
} from '../core/project'
import { detectCoverage, encodeCoverage } from '../core/rasterContour'
import {
  parseMachineProfile,
  ValidationError,
  type ArtworkEdit,
  type MachineProfile,
  type NestSettings,
} from '../core/recipe'
import { buildTimeline, type Timeline } from '../core/simulate'
import { SvgImportError } from '../core/svgImport'
import { defaultProfile, findProfile } from '../drivers/profiles'
import { createStore, useStore } from './createStore'
import { decodeImage } from './raster'
import { SAMPLE_NAME, sampleCommand, sampleSource, SWEEP_NAME, TEST_CUT_NAME } from './sample'

// Machine settings ---------------------------------------------------------

/** Connection and pacing settings. They belong to this computer, not to a project. */
export interface MachineSettings {
  readonly baudRate: number
  readonly flowControl: MachineProfile['serial']['flowControl']
  readonly chunkSizeBytes: number
  readonly interChunkDelayMs: number
}

const SETTINGS_KEY = 'webcut.machine-settings.v1'

export type TextStorage = Pick<Storage, 'getItem' | 'setItem'>

export function browserStorage(): TextStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    // Reading localStorage throws when the browser blocks site data.
    return null
  }
}

export function profileSettings(profile: MachineProfile): MachineSettings {
  const { baudRate, flowControl } = profile.serial
  return { baudRate, flowControl, ...profile.streaming }
}

/** Keeps each value only if this profile allows it. */
export function sanitizeSettings(value: unknown, profile: MachineProfile): MachineSettings {
  const defaults = profileSettings(profile)
  if (typeof value !== 'object' || value === null) return defaults
  const saved = value as Partial<Record<keyof MachineSettings, unknown>>
  const { serial } = profile
  const inRange = (n: unknown, min: number, max: number): n is number =>
    typeof n === 'number' && n >= min && n <= max
  return {
    baudRate:
      serial.supportedBaudRates.find((rate) => rate === saved.baudRate) ?? defaults.baudRate,
    flowControl:
      serial.supportedFlowControls.find((flow) => flow === saved.flowControl) ??
      defaults.flowControl,
    chunkSizeBytes:
      inRange(saved.chunkSizeBytes, 1, 4096) && Number.isInteger(saved.chunkSizeBytes)
        ? saved.chunkSizeBytes
        : defaults.chunkSizeBytes,
    interChunkDelayMs: inRange(saved.interChunkDelayMs, 0, 10_000)
      ? saved.interChunkDelayMs
      : defaults.interChunkDelayMs,
  }
}

function readAllSettings(storage: TextStorage | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? '{}')
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function loadSettings(
  profile: MachineProfile,
  storage: TextStorage | null = browserStorage(),
): MachineSettings {
  return sanitizeSettings(readAllSettings(storage)[profile.id], profile)
}

export function saveSettings(
  profile: MachineProfile,
  settings: MachineSettings,
  storage: TextStorage | null = browserStorage(),
): void {
  try {
    const all = { ...readAllSettings(storage), [profile.id]: settings }
    storage?.setItem(SETTINGS_KEY, JSON.stringify(all))
  } catch {
    // Storage can be full or blocked. The settings still apply to this visit.
  }
}

// Machine profiles ---------------------------------------------------------

const PROFILES_KEY = 'webcut.profiles.v1'

/** Profiles the user made or changed. One with a built-in id replaces the built-in. */
export function loadProfiles(storage: TextStorage | null = browserStorage()): MachineProfile[] {
  let saved: unknown
  try {
    saved = JSON.parse(storage?.getItem(PROFILES_KEY) ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(saved)) return []
  return saved.flatMap((value) => {
    try {
      return [parseMachineProfile(value)]
    } catch {
      return []
    }
  })
}

/** Returns false when the browser would not store them. */
export function storeProfiles(
  profiles: readonly MachineProfile[],
  storage: TextStorage | null = browserStorage(),
): boolean {
  try {
    storage?.setItem(PROFILES_KEY, JSON.stringify(profiles))
    return storage !== null
  } catch {
    return false
  }
}

// Studio state -------------------------------------------------------------

export type InspectorTab = 'job' | 'edit' | 'passes' | 'recipe' | 'diagnostics'

export interface Notice {
  readonly id: number
  readonly tone: 'info' | 'warning' | 'error'
  readonly title: string
  readonly message?: string
}

export interface StudioState {
  readonly history: History
  readonly settings: MachineSettings
  /** The user's own machine profiles. */
  readonly profiles: readonly MachineProfile[]
  /** Ids of the selected paths. The first is the base when combining them. */
  readonly selection: readonly string[]
  /** Edits whose settings are unfolded in the inspector. */
  readonly openEdits: readonly string[]
  /** Shows one copy on its own to edit. Only the view changes, never the job. */
  readonly isolated: boolean
  readonly transformTool: boolean
  readonly showTravel: boolean
  readonly showOrder: boolean
  readonly simulating: boolean
  readonly inspectorOpen: boolean
  readonly inspectorTab: InspectorTab
  readonly logOpen: boolean
  readonly dialog: 'send' | 'connect' | 'profiles' | 'about' | null
  readonly notices: readonly Notice[]
  /** Changes when the view should frame new content. */
  readonly fitRequest: { readonly id: number; readonly target: 'mat' | 'job' }
}

function initialProject(): Project {
  return applyCommand(createProject(sampleSource), sampleCommand)
}

function initialState(): StudioState {
  const profiles = loadProfiles()
  return {
    history: createHistory(initialProject()),
    settings: loadSettings(findProfile(defaultProfile.id, profiles)!),
    profiles,
    selection: [],
    openEdits: [],
    isolated: false,
    transformTool: true,
    showTravel: true,
    showOrder: false,
    simulating: false,
    inspectorOpen: typeof window === 'undefined' || window.innerWidth >= 992,
    inspectorTab: 'job',
    logOpen: false,
    dialog: null,
    notices: [],
    fitRequest: { id: 0, target: 'mat' },
  }
}

export const studio = createStore<StudioState>(initialState())

export function useStudio<S>(select: (state: StudioState) => S): S {
  return useStore(studio, select)
}

// Derived values -----------------------------------------------------------

/** Remembers the latest result, so components can share one computation. */
function memoLast<A extends readonly unknown[], R>(compute: (...args: A) => R): (...args: A) => R {
  let last: { args: A; result: R } | null = null
  return (...args) => {
    if (!last || last.args.some((arg, i) => !Object.is(arg, args[i]))) {
      last = { args, result: compute(...args) }
    }
    return last.result
  }
}

const sourceFor = memoLast(loadArtwork)

// The listed values are the cache key, so moving the job does not redo its edits.
const editedFor = memoLast(
  (
    source: Artwork,
    edits: Project['recipe']['edits'],
    layers: Project['recipe']['layers'],
    chordToleranceMm: number,
    scaleX: number,
    scaleY: number,
  ): Artwork =>
    editArtwork(source, {
      edits,
      layers,
      import: { chordToleranceMm },
      transform: { scaleX, scaleY, rotateDeg: 0, mirrorX: false },
    }),
)

/** The imported artwork, before any edits. */
export function selectSource({ source, recipe }: Project): Artwork {
  return sourceFor(source, recipe.import.chordToleranceMm)
}

/** The project's artwork with its edits applied. */
export function selectArtwork(project: Project): Artwork {
  const { recipe } = project
  const { chordToleranceMm } = recipe.import
  const { scaleX, scaleY } = recipe.transform
  return editedFor(selectSource(project), recipe.edits, recipe.layers, chordToleranceMm, scaleX, scaleY)
}

export function selectProfile(project: Project): MachineProfile {
  const { profiles } = studio.get()
  return (
    findProfile(project.recipe.profileId, profiles) ?? findProfile(defaultProfile.id, profiles)!
  )
}

/** The usable width: the loaded roll, or the machine's reach if that is less. */
export function selectRollWidth(project: Project): number {
  return Math.min(project.rollWidthMm, selectProfile(project).media.cuttingWidthMm)
}

export interface StudioJob extends CutJob {
  readonly timeline: Timeline
  /** False when the job has too many paths to sort in reasonable time. */
  readonly reordered: boolean
}

const EMPTY_TIMELINE = buildTimeline([], defaultProfile)

// The listed recipe sections are the cache key, so renaming a project is free.
const jobFor = memoLast(
  (
    artwork: Artwork,
    profile: MachineProfile,
    rollWidthMm: number,
    transform: Project['recipe']['transform'],
    grid: Project['recipe']['grid'],
    weeding: Project['recipe']['weeding'],
    placement: Project['recipe']['placement'],
    blade: Project['recipe']['blade'],
    optimize: Project['recipe']['optimize'],
    nest: Project['recipe']['nest'],
    layers: Project['recipe']['layers'],
    passes: Project['recipe']['passes'],
  ): StudioJob => {
    const base = studio.get().history.present
    const recipe = {
      ...base.recipe,
      transform,
      grid,
      weeding,
      placement,
      blade,
      optimize,
      nest,
      layers,
      passes,
    }
    const project = { ...base, recipe, rollWidthMm }
    const job = buildProjectJob(artwork, project, profile)
    return {
      ...job,
      timeline: job.output ? buildTimeline(job.toolpath, profile) : EMPTY_TIMELINE,
      reordered: canReorder(artwork, project),
    }
  },
)

export function selectJob(project: Project): StudioJob {
  const { recipe, rollWidthMm } = project
  return jobFor(
    selectArtwork(project),
    selectProfile(project),
    rollWidthMm,
    recipe.transform,
    recipe.grid,
    recipe.weeding,
    recipe.placement,
    recipe.blade,
    recipe.optimize,
    recipe.nest,
    recipe.layers,
    recipe.passes,
  )
}

export const useProject = () => useStudio((s) => s.history.present)
export const useSource = () => useStudio((s) => selectSource(s.history.present))
export const useArtwork = () => useStudio((s) => selectArtwork(s.history.present))
export const useJob = () => useStudio((s) => selectJob(s.history.present))
export const useProfile = () => useStudio((s) => selectProfile(s.history.present))

/** Seconds to transmit `bytes` with the current connection and pacing settings. */
export function transmitSeconds(
  bytes: number,
  profile: MachineProfile,
  settings: MachineSettings,
): number {
  const { baudRate, flowControl, chunkSizeBytes, interChunkDelayMs } = settings
  return estimateStreamSeconds(bytes, {
    serial: { ...profile.serial, baudRate, flowControl },
    streaming: { chunkSizeBytes, interChunkDelayMs },
  })
}

// Actions ------------------------------------------------------------------

let nextId = 1

export function notify(tone: Notice['tone'], title: string, message?: string): void {
  const notice: Notice = { id: nextId++, tone, title, ...(message ? { message } : {}) }
  studio.set({ notices: [...studio.get().notices.slice(-2), notice] })
}

export function dismissNotice(id: number): void {
  studio.set({ notices: studio.get().notices.filter((notice) => notice.id !== id) })
}

export function requestFit(target: 'mat' | 'job'): void {
  studio.set({ fitRequest: { id: nextId++, target } })
}

function explain(error: unknown): string {
  if (error instanceof ValidationError) return error.issues.slice(0, 3).join('; ')
  return error instanceof Error ? error.message : String(error)
}

const MERGE_WINDOW_MS = 1000
let lastEdit = { key: '', at: 0 }

/**
 * Runs a command as an undo step. Edits that repeat a `mergeKey` within a second
 * share one step. Returns false, with a notice, when the edit is not allowed.
 */
export function dispatch(command: Command, mergeKey = ''): boolean {
  const { history } = studio.get()
  const now = Date.now()
  const merge =
    mergeKey !== '' && lastEdit.key === mergeKey && now - lastEdit.at < MERGE_WINDOW_MS
  try {
    const next = runCommand(history, command, merge)
    if (countJobPoints(selectArtwork(next.present), next.present) > MAX_JOB_POINTS) {
      throw new Error('That is too much detail for one job. Use fewer copies or simpler artwork.')
    }
    lastEdit = { key: mergeKey, at: now }
    const fresh = command.type === 'load-artwork' || command.type === 'open-project'
    studio.set({ history: next, ...(fresh ? { selection: [], openEdits: [], isolated: false } : {}) })
    reloadSettings(history.present, next.present)
    return true
  } catch (error) {
    notify('error', 'That change was not applied', explain(error))
    return false
  }
}

/** Each machine profile has its own saved settings. */
function reloadSettings(before: Project, after: Project): void {
  if (before.recipe.profileId === after.recipe.profileId) return
  studio.set({ settings: loadSettings(selectProfile(after)) })
}

export function editRecipe(label: string, patch: RecipePatch, mergeKey?: string): boolean {
  return dispatch({ type: 'edit-recipe', label, patch }, mergeKey)
}

function travelHistory(step: (history: History) => History): void {
  const before = studio.get().history
  const after = step(before)
  if (after === before) return
  lastEdit = { key: '', at: 0 }
  studio.set({ history: after })
  reloadSettings(before.present, after.present)
}

export const undoEdit = () => travelHistory(undo)
export const redoEdit = () => travelHistory(redo)

// Machines -----------------------------------------------------------------

/** Switches machine. A roll that filled the old one, or is too wide, fills the new one. */
export function chooseProfile(profileId: string): boolean {
  const { history, profiles } = studio.get()
  const { rollWidthMm } = history.present
  const before = selectProfile(history.present).media.cuttingWidthMm
  const after = findProfile(profileId, profiles)?.media.cuttingWidthMm
  if (after === undefined) return false
  const refill = rollWidthMm === before || rollWidthMm > after
  return dispatch({ type: 'set-profile', profileId, ...(refill ? { rollWidthMm: after } : {}) })
}

function replaceProfiles(profiles: readonly MachineProfile[], changedId: string): void {
  const before = findProfile(changedId, studio.get().profiles)
  studio.set({ profiles })
  if (!storeProfiles(profiles)) {
    notify('warning', 'This browser did not save the profile', 'It lasts until you close the page. Export it to keep it.')
  }
  const after = findProfile(changedId, profiles)
  const pacing = (p: MachineProfile | undefined) => JSON.stringify(p && [p.serial, p.streaming])
  // Connection settings saved earlier would otherwise hide the profile's new ones.
  if (after && pacing(before) !== pacing(after)) saveSettings(after, profileSettings(after))
  studio.set({ settings: loadSettings(selectProfile(studio.get().history.present)) })
}

/** Adds a profile, or replaces the one with the same id. */
export function saveProfile(profile: MachineProfile): void {
  const { profiles } = studio.get()
  const known = profiles.some((other) => other.id === profile.id)
  replaceProfiles(
    known ? profiles.map((other) => (other.id === profile.id ? profile : other)) : [...profiles, profile],
    profile.id,
  )
}

/** Deletes one of the user's profiles, which restores a built-in with the same id. */
export function removeProfile(id: string): void {
  const { profiles, history } = studio.get()
  const left = profiles.filter((profile) => profile.id !== id)
  if (!findProfile(id, left)) {
    if (history.present.recipe.profileId === id) chooseProfile(defaultProfile.id)
    // Undo must not bring back a machine whose settings are gone.
    const forget = (project: Project): Project =>
      project.recipe.profileId === id
        ? { ...project, recipe: { ...project.recipe, profileId: defaultProfile.id } }
        : project
    const { past, present, future } = studio.get().history
    const steps = (list: History['past']) =>
      list.map((step) => ({ ...step, project: forget(step.project) }))
    studio.set({ history: { past: steps(past), present: forget(present), future: steps(future) } })
  }
  replaceProfiles(left, id)
}

// Artwork edits ------------------------------------------------------------

/** Selected paths that still exist, in the order they were picked. */
export function selectSelection(state: StudioState): readonly string[] {
  return selectionFor(state.selection, selectArtwork(state.history.present))
}

const selectionFor = memoLast((selection: readonly string[], artwork: Artwork) => {
  const known = new Set(artwork.polylines.map((line) => line.id))
  return selection.filter((id) => known.has(id))
})

export const useSelection = () => useStudio(selectSelection)

/** Selects one path, or adds and removes paths one at a time. */
export function pickPath(id: string | null, toggle: boolean): void {
  const selection = selectSelection(studio.get())
  if (id === null) studio.set({ selection: toggle ? selection : [] })
  else if (!toggle) studio.set({ selection: [id] })
  else {
    const without = selection.filter((other) => other !== id)
    studio.set({ selection: without.length < selection.length ? without : [...selection, id] })
  }
}

/** The selected shape, even when a later edit has used it up and it is no longer cut itself. */
export function selectShape({ selection, history }: StudioState): ShapeEdit | null {
  if (selection.length !== 1) return null
  const edit = history.present.recipe.edits.find(({ id }) => id === selection[0])
  return edit?.type === 'shape' ? edit : null
}

/** At this width and below, the inspector covers the mat. Matches the shell's breakpoint. */
export const inspectorCoversMat = () =>
  typeof window !== 'undefined' && window.matchMedia('(max-width: 48em)').matches

/** Selects an edit and unfolds its settings in the inspector. */
export function showEdit(id: string): void {
  studio.set({ selection: [id], openEdits: [id], inspectorOpen: true, inspectorTab: 'edit' })
}

export function selectAll(): void {
  const { polylines } = selectArtwork(studio.get().history.present)
  studio.set({ selection: [...new Set(polylines.flatMap((line) => line.id ?? []))] })
}

function applyNewEdit(label: string, edit: NewEdit): boolean {
  const { id, patch } = addEdit(studio.get().history.present.recipe, edit)
  if (!editRecipe(label, patch)) return false
  if (inspectorCoversMat()) {
    // Opening the inspector would hide what was just added.
    studio.set({ selection: [id], openEdits: [id], inspectorTab: 'edit' })
    notify('info', 'Added to your edits', 'Its settings are in the inspector, under Edit.')
  } else showEdit(id)
  return true
}

/** Combines the selected paths into one shape. The first one picked is the base. */
export function combineSelection(op: BooleanOp): boolean {
  const paths = [...selectSelection(studio.get())]
  return paths.length >= 2 && applyNewEdit(op, { type: 'boolean', op, paths })
}

/** Draws a border around the selection, or around everything. */
export function outlineSelection(offsetMm = 2): boolean {
  const paths = [...selectSelection(studio.get())]
  return applyNewEdit('outline', { type: 'outline', paths, offsetMm, keep: true })
}

type ShapePlace = Pick<ShapeEdit, 'rightMm' | 'upMm'>

/** Adds a shape in the middle of the artwork, or at a place measured from it. */
export function addShape(shape: ShapeEdit['shape'], at: ShapePlace = { rightMm: 0, upMm: 0 }): boolean {
  return applyNewEdit(shape === 'ellipse' ? 'add circle' : 'add rectangle', {
    type: 'shape',
    shape,
    ...at,
    widthMm: 10,
    heightMm: 10,
    cornerMm: 0,
    rotateDeg: 0,
  })
}

/** Adds the same shape again, a little to the side so that both can be seen. */
export function duplicateShape({ id: _, ...shape }: ShapeEdit): boolean {
  const { rightMm, upMm } = shape
  return applyNewEdit('duplicate shape', { ...shape, rightMm: rightMm + 5, upMm: upMm - 5 })
}

export function changeEdit(edit: ArtworkEdit, mergeKey: string): boolean {
  const { recipe } = studio.get().history.present
  return editRecipe('edit settings', updateEditPatch(recipe, edit), `${edit.id}/${mergeKey}`)
}

export function removeEdit(id: string): boolean {
  return editRecipe('remove edit', removeEditPatch(studio.get().history.present.recipe, id))
}

/** Removes the selected edits in one step. Imported paths stay, since the source never changes. */
export function removeSelectedEdits(): boolean {
  const { selection, history } = studio.get()
  const { recipe } = history.present
  const doomed = recipe.edits.filter(({ id }) => selection.includes(id))
  if (doomed.length === 0) return false
  const { edits, layers } = doomed.reduce(
    (left, { id }) => patchRecipe(left, removeEditPatch(left, id)),
    recipe,
  )
  return editRecipe('remove edit', { edits, layers })
}

/** Shows one copy on its own, or goes back to the whole job. */
export function setIsolated(isolated: boolean): void {
  studio.set(isolated ? { isolated, transformTool: true, simulating: false } : { isolated })
}

/**
 * Changes how the image is traced. Shapes are known by their order, so this warns
 * when layers or edits may now apply to different ones.
 */
export function editImage(label: string, patch: Partial<RasterSource>, mergeKey?: string): boolean {
  const trace = () => {
    const { source, recipe } = studio.get().history.present
    return sourceFor(source, recipe.import.chordToleranceMm).polylines
  }
  const before = trace()
  const { recipe } = studio.get().history.present
  if (!dispatch({ type: 'edit-raster', label, patch }, mergeKey)) return false
  const named = [
    ...recipe.layers.flatMap((layer) => layer.paths),
    ...recipe.edits.flatMap((edit) => (edit.type === 'shape' ? [] : edit.paths)),
  ].some((id) => id.startsWith('p'))
  if (named && patch.widthMm === undefined && !sameShapes(before, trace())) {
    notify(
      'warning',
      'The image now has different shapes',
      'Check your layers and edits, because they may apply to other shapes than before.',
    )
  }
  return true
}

/** True when both lists hold roughly the same shapes in the same order. */
function sameShapes(a: Artwork['polylines'], b: Artwork['polylines']): boolean {
  return (
    a.length === b.length &&
    a.every((line, i) => {
      const before = computeBounds([line])
      const after = computeBounds([b[i]!])
      if (!before || !after) return before === after
      const reach = Math.max(1, Math.min(before.width, before.height) / 4)
      return (['minX', 'minY', 'maxX', 'maxY'] as const).every(
        (side) => Math.abs(before[side] - after[side]) <= reach,
      )
    })
  )
}

export function editNest(label: string, patch: Partial<NestSettings>, mergeKey?: string): boolean {
  return editRecipe(label, { nest: patch }, mergeKey)
}

/** Turns auto-nesting on, starting from as many copies as the grid had. */
export function toggleNest(): boolean {
  const { nest, grid } = studio.get().history.present.recipe
  if (nest.enabled) return editNest('auto-nest', { enabled: false })
  const copies = nest.copies > 1 ? nest.copies : Math.min(500, grid.rows * grid.columns)
  return editNest('auto-nest', { enabled: true, copies })
}

// Settings and files -------------------------------------------------------

export function updateSettings(change: Partial<MachineSettings>): void {
  const profile = selectProfile(studio.get().history.present)
  const settings = sanitizeSettings({ ...studio.get().settings, ...change }, profile)
  studio.set({ settings })
  saveSettings(profile, settings)
}

/** Loads artwork or a whole project, then frames it. */
export function loadAndFit(command: Command): boolean {
  const loaded = dispatch(command)
  if (loaded) requestFit(command.type === 'load-artwork' && [TEST_CUT_NAME, SWEEP_NAME].includes(command.name ?? '') ? 'job' : 'mat')
  return loaded
}

const MAX_ARTWORK_MB = 20
/** Larger than the SVG limit, because a project holds its SVG as escaped text. */
const MAX_PROJECT_MB = 64
const BUILT_IN_NAMES = [SAMPLE_NAME, TEST_CUT_NAME, SWEEP_NAME, 'Untitled job']

/** Keeps a name the user chose. Replaces a built-in one with the file's. */
function renameAfter(fileName: string): { name?: string } {
  const { name } = studio.get().history.present.recipe
  const stem = fileName.replace(/\.[a-z]+$/i, '').trim().slice(0, 200)
  return BUILT_IN_NAMES.includes(name) && stem !== '' ? { name: stem } : {}
}

/** Images carry no reliable size, so assume 96 dots per inch, up to this length. */
const MAX_IMAGE_MM = 150

/** Traces the subject of an image and gives it a die-cut border. */
export async function importImage(fileName: string, file: Blob): Promise<boolean> {
  try {
    const { image, originalWidth, originalHeight } = await decodeImage(file)
    const coverage = detectCoverage(image)
    const mmPerPx = Math.min(25.4 / 96, MAX_IMAGE_MM / Math.max(originalWidth, originalHeight))
    const source = {
      kind: 'raster',
      fileName: fileName.slice(0, 500),
      widthPx: image.width,
      heightPx: image.height,
      coverage: encodeCoverage(coverage),
      widthMm: Number((originalWidth * mmPerPx).toFixed(2)),
      threshold: 0.5,
      holes: false,
      minAreaMm2: 1,
    } as const
    if (sourceFor(source, studio.get().history.present.recipe.import.chordToleranceMm).polylines.length === 0) {
      notify(
        'error',
        `No clear subject in ${fileName}`,
        'Use an image with a transparent or plain background.',
      )
      return false
    }
    const loaded = loadAndFit({
      type: 'load-artwork',
      source,
      layout: {
        placement: { xMm: 10, yMm: 10 },
        edits: [{ type: 'outline', id: 'e1', paths: [], offsetMm: 2, keep: false }],
      },
      ...renameAfter(fileName),
    })
    if (loaded) {
      notify('info', `Traced ${fileName}`, 'It has a 2 mm border. Change its size and border under Edit.')
    }
    return loaded
  } catch (error) {
    notify('error', `Could not import ${fileName}`, explain(error))
    return false
  }
}

export function importSvgText(fileName: string, svg: string): boolean {
  const project = studio.get().history.present
  const source = { kind: 'svg', fileName: fileName.slice(0, 500), svg } as const
  let artwork: Artwork
  try {
    artwork = sourceFor(source, project.recipe.import.chordToleranceMm)
  } catch (error) {
    if (!(error instanceof SvgImportError)) throw error
    notify('error', `Could not import ${fileName}`, error.message)
    return false
  }
  if (artwork.polylines.length === 0) {
    notify(
      'error',
      `Nothing to cut in ${fileName}`,
      artwork.warnings.join(' ') || 'The file has no vector shapes.',
    )
    return false
  }
  const loaded = loadAndFit({
    type: 'load-artwork',
    source,
    layout: { placement: { xMm: 10, yMm: 10 } },
    ...renameAfter(fileName),
  })
  if (loaded && artwork.warnings.length > 0) {
    notify('warning', `Imported ${fileName} with changes`, artwork.warnings.join(' '))
  }
  return loaded
}

/**
 * Opens project file text. With `anyMachine`, a project for a machine that is not
 * set up here opens on the current one instead of being refused.
 */
export function openProjectText(
  fileName: string,
  text: string,
  { anyMachine = false }: { readonly anyMachine?: boolean } = {},
): boolean {
  try {
    let project = parseProject(text)
    const wanted = project.recipe.profileId
    if (!findProfile(wanted, studio.get().profiles)) {
      if (!anyMachine) throw new Error(`It uses a machine profile that is not installed: ${wanted}`)
      const { id, name } = selectProfile(studio.get().history.present)
      project = applyCommand(project, { type: 'set-profile', profileId: id })
      notify('warning', 'Made for another machine', `"${wanted}" is not set up here, so this uses ${name}.`)
    }
    // Make sure the artwork can be read before replacing anything.
    selectArtwork(project)
    return loadAndFit({ type: 'open-project', project })
  } catch (error) {
    notify('error', `Could not open ${fileName}`, explain(error))
    return false
  }
}

const IMAGE_FILE = /\.(png|jpe?g|webp)$/i

/** Opens an SVG, an image or a project file, from the picker or dropped on the page. */
export async function openFile(file: File): Promise<void> {
  const isProject = /\.json$/i.test(file.name)
  const limit = isProject ? MAX_PROJECT_MB : MAX_ARTWORK_MB
  if (file.size > limit * 1024 * 1024) {
    notify('error', `${file.name} is too large`, `The limit is ${limit} MB.`)
    return
  }
  if (IMAGE_FILE.test(file.name)) {
    await importImage(file.name, file)
    return
  }
  if (!isProject && !/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') {
    notify('error', `Cannot open ${file.name}`, `Use an .svg, .png or ${PROJECT_EXTENSION} file.`)
    return
  }
  let text: string
  try {
    text = await file.text()
  } catch {
    notify('error', `Could not read ${file.name}`)
    return
  }
  if (isProject) openProjectText(file.name, text)
  else importSvgText(file.name, text)
}
