import { PROJECT_EXTENSION, serializeProject } from '../core/project'
import { compileMarkedPasses } from '../drivers/hpgl'
import { serializeProfile } from '../drivers/profiles'
import type { MachineProfile } from '../core/recipe'
import { createShareUrl } from './shareUrl'
import { notify, selectJob, selectProfile, studio } from './store'

function download(fileName: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  // Some browsers read the URL after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Makes a project name safe to use as a file name on any system. */
export function fileStem(name: string): string {
  const safe = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
  return safe || 'job'
}

const currentProject = () => studio.get().history.present

export function downloadProject(): void {
  const project = currentProject()
  const name = `${fileStem(project.recipe.name)}${PROJECT_EXTENSION}`
  download(name, serializeProject(project), 'application/json')
}

export function downloadRecipe(): void {
  const { recipe } = currentProject()
  const text = `${JSON.stringify(recipe, null, 2)}\n`
  download(`${fileStem(recipe.name)}.recipe.json`, text, 'application/json')
}

export function downloadProfile(profile: MachineProfile): void {
  download(`${profile.id}.json`, serializeProfile(profile), 'application/json')
}

/** Copies a link to the project, or saves it as a file when the link would be too long. */
export async function shareProject(): Promise<void> {
  const project = currentProject()
  const share = await createShareUrl(project, window.location.href)
  if (!share.ok) {
    downloadProject()
    notify(
      'warning',
      'Too detailed for a link',
      `Saved as a ${PROJECT_EXTENSION} file instead. Send that file to share this project.`,
    )
    return
  }
  try {
    await navigator.clipboard.writeText(share.url)
    notify('info', 'Link copied', 'It contains the whole project, including the artwork.')
  } catch {
    window.history.replaceState(null, '', share.url)
    notify('warning', 'The browser blocked copying', 'Copy the link from the address bar instead.')
  }
}

/** Exports one pass by index, or the whole job. Markers are comments between passes. */
export function downloadHpgl(options: { pass?: number | undefined; markers?: boolean } = {}): void {
  const project = currentProject()
  const job = selectJob(project)
  const pass = options.pass === undefined ? undefined : job.passes[options.pass]
  // A pass that no longer exists must not turn into the whole job.
  const output = options.pass === undefined ? job.output : pass?.output
  if (!output || output.pathCount === 0) {
    notify('error', 'There is nothing to export')
    return
  }
  const stem = fileStem(project.recipe.name)
  const name = pass ? `${stem}.pass-${options.pass! + 1}-${pass.settings.id}` : stem
  const marked = !pass && options.markers
    ? compileMarkedPasses(
        job.passes.map(({ settings, toolpath }) => ({ name: settings.name, polylines: toolpath })),
        selectProfile(project),
      )
    : output
  download(`${name}.hpgl`, marked.hpgl, 'application/octet-stream')
  if (job.report.hasErrors) {
    notify('warning', 'Exported with errors', 'Check the Diagnostics tab before cutting this file.')
  }
}
