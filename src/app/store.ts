/** Studio state: the project with its undo history, machine settings and view options. */
import {
  applyCommand,
  createHistory,
  redo,
  runCommand,
  undo,
  type Command,
  type History,
  type RecipePatch,
} from '../core/commands'
import { estimateStreamSeconds } from '../core/diagnostics'
import type { CutJob } from '../core/pipeline'
import {
  buildProjectJob,
  canReorder,
  countJobPoints,
  createProject,
  loadArtwork,
  MAX_JOB_POINTS,
  parseProject,
  PROJECT_EXTENSION,
  type Artwork,
  type Project,
} from '../core/project'
import { ValidationError, type MachineProfile } from '../core/recipe'
import { buildTimeline, type Timeline } from '../core/simulate'
import { SvgImportError } from '../core/svgImport'
import { defaultProfile, findProfile } from '../drivers/profiles'
import { createStore, useStore } from './createStore'
import { SAMPLE_NAME, sampleCommand, sampleSource, TEST_CUT_NAME } from './sample'

// Machine settings ---------------------------------------------------------

/** Connection and pacing settings. They belong to this computer, not to a project. */
export interface MachineSettings {
  readonly baudRate: number
  readonly flowControl: MachineProfile['serial']['flowControl']
  readonly chunkSizeBytes: number
  readonly interChunkDelayMs: number
}

const SETTINGS_KEY = 'webcut.machine-settings.v1'

type TextStorage = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): TextStorage | null {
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

// Studio state -------------------------------------------------------------

export type InspectorTab = 'job' | 'recipe' | 'diagnostics'

export interface Notice {
  readonly id: number
  readonly tone: 'info' | 'warning' | 'error'
  readonly title: string
  readonly message?: string
}

export interface StudioState {
  readonly history: History
  readonly settings: MachineSettings
  readonly transformTool: boolean
  readonly showTravel: boolean
  readonly showOrder: boolean
  readonly simulating: boolean
  readonly inspectorOpen: boolean
  readonly inspectorTab: InspectorTab
  readonly logOpen: boolean
  readonly dialog: 'send' | 'connect' | null
  readonly notices: readonly Notice[]
  /** Changes when the view should frame new content. */
  readonly fitRequest: { readonly id: number; readonly target: 'mat' | 'job' }
}

function initialProject(): Project {
  return applyCommand(createProject(sampleSource), sampleCommand)
}

function initialState(): StudioState {
  return {
    history: createHistory(initialProject()),
    settings: loadSettings(defaultProfile),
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

const artworkFor = memoLast(loadArtwork)

export function selectArtwork(project: Project): Artwork {
  return artworkFor(project.source, project.recipe.import.chordToleranceMm)
}

export function selectProfile(project: Project): MachineProfile {
  return findProfile(project.recipe.profileId) ?? defaultProfile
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
  ): StudioJob => {
    const base = studio.get().history.present
    const recipe = { ...base.recipe, transform, grid, weeding, placement, blade, optimize }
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
  )
}

export const useProject = () => useStudio((s) => s.history.present)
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
    studio.set({ history: next })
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

export function updateSettings(change: Partial<MachineSettings>): void {
  const profile = selectProfile(studio.get().history.present)
  const settings = sanitizeSettings({ ...studio.get().settings, ...change }, profile)
  studio.set({ settings })
  saveSettings(profile, settings)
}

/** Loads artwork or a whole project, then frames it. */
export function loadAndFit(command: Command): boolean {
  const loaded = dispatch(command)
  if (loaded) requestFit(command.type === 'load-artwork' && command.name === TEST_CUT_NAME ? 'job' : 'mat')
  return loaded
}

const MAX_SVG_MB = 20
/** Larger than the SVG limit, because a project holds its SVG as escaped text. */
const MAX_PROJECT_MB = 64
const BUILT_IN_NAMES = [SAMPLE_NAME, TEST_CUT_NAME, 'Untitled job']

export function importSvgText(fileName: string, svg: string): boolean {
  const project = studio.get().history.present
  const source = { kind: 'svg', fileName: fileName.slice(0, 500), svg } as const
  let artwork: Artwork
  try {
    artwork = artworkFor(source, project.recipe.import.chordToleranceMm)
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
  // Keep a name the user chose. Replace a built-in one with the file's.
  const baseName = fileName.replace(/\.svg$/i, '').trim().slice(0, 200)
  const rename = BUILT_IN_NAMES.includes(project.recipe.name) && baseName !== ''
  const layout = { placement: { xMm: 10, yMm: 10 } }
  const loaded = loadAndFit({
    type: 'load-artwork',
    source,
    layout,
    ...(rename ? { name: baseName } : {}),
  })
  if (loaded && artwork.warnings.length > 0) {
    notify('warning', `Imported ${fileName} with changes`, artwork.warnings.join(' '))
  }
  return loaded
}

export function openProjectText(fileName: string, text: string): boolean {
  try {
    const project = parseProject(text)
    if (!findProfile(project.recipe.profileId)) {
      throw new Error(`It uses a machine profile that is not installed: ${project.recipe.profileId}`)
    }
    // Make sure the artwork can be read before replacing anything.
    selectArtwork(project)
    return loadAndFit({ type: 'open-project', project })
  } catch (error) {
    notify('error', `Could not open ${fileName}`, explain(error))
    return false
  }
}

/** Opens an SVG or a project file, from the picker or dropped on the page. */
export async function openFile(file: File): Promise<void> {
  const isProject = /\.json$/i.test(file.name)
  const limit = isProject ? MAX_PROJECT_MB : MAX_SVG_MB
  if (file.size > limit * 1024 * 1024) {
    notify('error', `${file.name} is too large`, `The limit is ${limit} MB.`)
    return
  }
  if (!isProject && !/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') {
    notify('error', `Cannot open ${file.name}`, `Use an .svg or ${PROJECT_EXTENSION} file.`)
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
