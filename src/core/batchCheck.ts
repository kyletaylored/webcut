/** Compiles sample projects for every machine profile, to catch profiles that cannot cut. */
import { buildProjectJob, loadProjectArtwork, type Project } from './project'
import { parseMachineProfile, type MachineProfile } from './recipe'

export interface ProfileFile {
  readonly fileName: string
  readonly value: unknown
}

export interface CheckResult {
  readonly fileName: string
  readonly sample: string
  readonly problems: readonly string[]
  readonly pathCount: number
  readonly byteLength: number
}

/** Largest coordinates that stay on the machine, in its own units. */
function machineLimits({ axes, hpgl, media }: MachineProfile): { x: number; y: number } {
  const across = Math.round(media.cuttingWidthMm * hpgl.unitsPerMm * hpgl.scaleAcross)
  const feed = media.maxFeedMm === null ? Infinity : Math.round(media.maxFeedMm * hpgl.unitsPerMm * hpgl.scaleFeed)
  return axes.swapXY ? { x: feed, y: across } : { x: across, y: feed }
}

/** Reads a program back and reports anything a plain HPGL cutter could trip over. */
export function checkProgram(hpgl: string, profile: MachineProfile): string[] {
  const problems: string[] = []
  if (!hpgl.startsWith('IN;PA;SP1;')) problems.push('does not start by resetting the machine')
  if (!hpgl.endsWith('PU0,0;SP0;')) problems.push('does not end with the blade up at the origin')
  const commands = hpgl.split(';').slice(0, -1)
  const strange = commands.find((c) => !/^(IN|PA|SP\d|P[UD]-?\d+,-?\d+(,-?\d+,-?\d+)*)$/.test(c))
  if (strange !== undefined) problems.push(`contains an unexpected command: ${strange.slice(0, 40)}`)
  const limits = machineLimits(profile)
  const outside = commands.some((command) => {
    if (!/^P[UD]/.test(command)) return false
    const numbers = command.slice(2).split(',').map(Number)
    return numbers.some((n, i) => n < 0 || n > (i % 2 === 0 ? limits.x : limits.y))
  })
  if (outside) problems.push('moves outside the cutting area')
  const points = Math.max(0, ...commands.map((c) => (c.startsWith('PD') ? c.split(',').length / 2 : 0)))
  if (points > profile.hpgl.maxPointsPerCommand) problems.push('puts too many points in one command')
  return problems
}

function checkProject(project: Project, profile: MachineProfile): Omit<CheckResult, 'fileName' | 'sample'> {
  const own = { ...project, recipe: { ...project.recipe, profileId: profile.id } }
  const build = () => buildProjectJob(loadProjectArtwork(own), own, profile)
  const job = build()
  // Other warnings are about the sample's own shapes, not the profile.
  const problems = job.report.diagnostics
    .filter((d) => d.severity === 'error' || d.code === 'mirrored-axes')
    .map((d) => d.message)
  if (!job.output) return { problems: [...problems, 'did not compile'], pathCount: 0, byteLength: 0 }
  problems.push(...checkProgram(job.output.hpgl, profile))
  if (job.passes.length > 1) {
    for (const { output, settings } of job.passes) {
      for (const problem of checkProgram(output!.hpgl, profile)) {
        problems.push(`pass "${settings.name}" ${problem}`)
      }
    }
  }
  if (build().output!.hpgl !== job.output.hpgl) problems.push('compiles differently each time')
  const { pathCount, byteLength } = job.output
  return { problems, pathCount, byteLength }
}

/** One result for each profile and sample. Never throws for a bad profile. */
export function checkProfiles(
  files: readonly ProfileFile[],
  samples: Readonly<Record<string, Project>>,
): CheckResult[] {
  const seen = new Map<string, string>()
  return files.flatMap(({ fileName, value }) => {
    const failed = (sample: string, problem: string): CheckResult => ({
      fileName,
      sample,
      problems: [problem],
      pathCount: 0,
      byteLength: 0,
    })
    const explain = (error: unknown) => (error instanceof Error ? error.message : String(error))
    let profile: MachineProfile
    try {
      profile = parseMachineProfile(value)
    } catch (error) {
      return [failed('format', explain(error))]
    }
    const twin = seen.get(profile.id)
    if (twin) return [failed('format', `uses the same id as ${twin}`)]
    seen.set(profile.id, fileName)
    return Object.entries(samples).map(([sample, project]) => {
      try {
        return { fileName, sample, ...checkProject(project, profile) }
      } catch (error) {
        return failed(sample, explain(error))
      }
    })
  })
}
