import { PROJECT_EXTENSION, serializeProject } from '../core/project'
import { notify, selectJob, studio } from './store'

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

export function downloadHpgl(): void {
  const project = currentProject()
  const job = selectJob(project)
  if (!job.output || job.output.pathCount === 0) {
    notify('error', 'There is nothing to export')
    return
  }
  download(`${fileStem(project.recipe.name)}.hpgl`, job.output.hpgl, 'application/octet-stream')
  if (job.report.hasErrors) {
    notify('warning', 'Exported with errors', 'Check the Diagnostics tab before cutting this file.')
  }
}
