/** The checks and corrections made before a first real cut. */
import { describe, expect, it } from 'vitest'
import { orientationCommand, sizeTestCommand } from '../app/sample'
import { checkProfiles, checkProgram } from '../core/batchCheck'
import { alignmentCut } from '../core/bladeOffset'
import { applyCommand } from '../core/commands'
import { computeBounds, distance, tracePoints, type Point, type Polyline } from '../core/geometry'
import { buildCutJob } from '../core/pipeline'
import { buildProjectJob, createProject, loadProjectArtwork } from '../core/project'
import { CORNERS, parseMachineProfile, parseRecipe, type CutRecipeInput, type MachineProfile } from '../core/recipe'
import { compileDryRun } from '../drivers/hpgl'
import { builtInProfiles, correctOrientation, correctSize, defaultProfile, SEEN_SHAPES } from '../drivers/profiles'
import { closed, distanceToPath, open, square } from './helpers'

const jobFor = (command: Parameters<typeof applyCommand>[1], profile: MachineProfile) => {
  const project = applyCommand(createProject({ kind: 'test-cut', sizeMm: 20, insetMm: 0, levels: 1 }), command)
  return buildProjectJob(loadProjectArtwork(project), project, profile)
}

/** Blade-down positions in machine units, one list for each path. */
const cutsIn = (hpgl: string): Point[][] => {
  const cuts: Point[][] = []
  for (const command of hpgl.split(';')) {
    if (!/^P[UD]-?\d/.test(command)) continue
    const v = command.slice(2).split(',').map(Number)
    const points = Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[i * 2]!, y: v[i * 2 + 1]! }))
    if (command.startsWith('PU')) cuts.push(points)
    else cuts.at(-1)!.push(...points)
  }
  return cuts.filter((points) => points.length > 1)
}

describe('blade starting direction', () => {
  const offset = 0.25
  /** Tows a tip behind the holder. The blade keeps its angle while it is lifted. */
  const cutWith = (toolpath: readonly Polyline[], firstAngle: number): Point[][] => {
    let angle = firstAngle
    return toolpath.map(({ points }) => {
      let at = points[0]!
      let tip = { x: at.x - offset * Math.cos(angle), y: at.y - offset * Math.sin(angle) }
      const trail = [tip]
      for (const to of points.slice(1)) {
        const steps = Math.max(1, Math.ceil(distance(at, to) / 0.002))
        for (let k = 1; k <= steps; k++) {
          const c = { x: at.x + ((to.x - at.x) * k) / steps, y: at.y + ((to.y - at.y) * k) / steps }
          const pull = distance(tip, c)
          tip = { x: c.x + ((tip.x - c.x) * offset) / pull, y: c.y + ((tip.y - c.y) * offset) / pull }
          trail.push(tip)
        }
        at = to
      }
      angle = Math.atan2(at.y - tip.y, at.x - tip.x)
      return trail
    })
  }
  const art = [square(8), closed([12, 0], [20, 3], [12, 6]), open([2, 12], [9, 15], [16, 12])]
  const worst = (alignStart: boolean, firstAngle: number) => {
    const { design, toolpath } = buildCutJob(art, parseRecipe({ blade: { alignStart } }), defaultProfile)
    const trails = cutWith(toolpath, firstAngle)
    return Math.max(
      ...design.map((line, i) =>
        line.role === 'align' ? 0 : Math.max(...trails[i]!.map((p) => distanceToPath(p, tracePoints(line)))),
      ),
    )
  }

  it.each([0, 1, 2, 3, 4, 5, 6])('cuts clean starts when the blade first points at %i rad', (angle) => {
    expect(worst(true, angle)).toBeLessThan(0.02)
  })

  it('would hook at the start without it', () => {
    expect(worst(false, 3)).toBeGreaterThan(0.2)
  })

  it('keeps the blade off the job and inside the machine, at any offset that fits', () => {
    const job = computeBounds([square(20, 3, 3)])!
    for (const offsetMm of [0.1, 0.25, 0.9, 2]) {
      for (const p of alignmentCut(job, offsetMm, { x: 0, y: 0 })!.points) {
        expect(p.x).toBeGreaterThanOrEqual(0)
        expect(p.y).toBeGreaterThanOrEqual(0)
        expect(job.minY - p.y).toBeGreaterThan(offsetMm)
      }
    }
    expect(alignmentCut(job, 3, { x: 0, y: 0 })).toBeNull()
  })

  it('uses the other margin when there is no room on one side', () => {
    const { points } = alignmentCut(computeBounds([square(20, 5, 0)])!, 0.25, { x: 0, y: 0 })!
    expect(points[0]!.x).toBe(points[1]!.x)
    expect(points[0]!.x).toBeLessThan(5)
  })

  it('stays reachable when the pointer correction is negative', () => {
    const profile = { ...defaultProfile, origin: { ...defaultProfile.origin, offsetMm: { x: -2, y: -2 } } }
    const { report, design } = buildCutJob([square(10)], parseRecipe({ placement: { xMm: 4, yMm: 4 } }), profile)
    expect(design[0]!.role).toBe('align')
    expect(report.diagnostics).toEqual([])
  })

  it('warns when there is no room, and is left out when it is off or there is no offset', () => {
    const run = (input: CutRecipeInput) => buildCutJob([square(10)], parseRecipe(input), defaultProfile)
    const tight = run({ placement: { xMm: 0.3, yMm: 0.3 } })
    expect(tight.report.diagnostics).toMatchObject([{ code: 'no-blade-alignment', severity: 'warning' }])
    for (const blade of [{ alignStart: false }, { compensate: false }, { offsetMm: 0 }]) {
      const { design, report } = run({ blade })
      expect(design.map((line) => line.role)).toEqual(['artwork'])
      expect(report.diagnostics).toEqual([])
    }
  })

  it('points the blade again in every pass, without moving the job on an inverted feed', () => {
    const profile = { ...defaultProfile, axes: { swapXY: true, invertX: true, invertY: true } }
    const layers = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]
    const passes = [{ id: 'one', name: 'One', layers: ['a'] }, { id: 'two', name: 'Two', layers: ['b'] }]
    const run = (alignStart: boolean) =>
      buildCutJob([square(10), { ...square(5, 20), layer: 'b' }], parseRecipe({ layers, passes, blade: { alignStart } }), profile)
    expect(run(true).passes.map((pass) => pass.toolpath[0]!.role)).toEqual(['align', 'align'])
    const furthest = (hpgl: string, skip: number) =>
      Math.max(...cutsIn(hpgl).slice(skip).flat().map((p) => p.x))
    const [on, off] = [run(true).passes[0]!.output!, run(false).passes[0]!.output!]
    expect(furthest(on.hpgl, 1)).toBe(furthest(off.hpgl, 0))
    expect(on.pathCount).toBe(off.pathCount)
  })
})

describe('direction test', () => {
  // Directions as seen from the front: x runs right and y runs towards the viewer.
  type Axes = readonly [x: Point, y: Point]
  const machines: Axes[] = [
    [{ x: 1, y: 0 }, { x: 0, y: 1 }],
    [{ x: 0, y: 1 }, { x: 1, y: 0 }],
  ].flatMap(([a, b]) =>
    [1, -1].flatMap((i) =>
      [1, -1].map((k): Axes => [{ x: a!.x * i, y: a!.y * i }, { x: b!.x * k, y: b!.y * k }]),
    ),
  )
  const profiles = CORNERS.flatMap((corner) =>
    Array.from({ length: 8 }, (_, bits): MachineProfile => ({
      ...defaultProfile,
      axes: { swapXY: (bits & 1) > 0, invertX: (bits & 2) > 0, invertY: (bits & 4) > 0 },
      origin: { ...defaultProfile.origin, corner },
    })),
  )
  const upright = [[-15, -20], [15, -20], [15, -11], [-5, -11], [-5, -4], [8, -4], [8, 5], [-5, 5], [-5, 20], [-15, 20]]

  /** Runs the real test job on a pretend machine and finds the picture that matches. */
  const look = (profile: MachineProfile, [x, y]: Axes) => {
    const recipe = { type: 'edit-recipe', label: '', patch: { blade: { compensate: false } } } as const
    const project = applyCommand(applyCommand(createProject({ kind: 'test-cut', sizeMm: 9, insetMm: 0, levels: 1 }), orientationCommand), recipe)
    const { output } = buildProjectJob(loadProjectArtwork(project), project, profile)
    const seen = cutsIn(output!.hpgl)[0]!.map((p) => ({ x: (p.x * x.x + p.y * y.x) / 40, y: (p.x * x.y + p.y * y.y) / 40 }))
    const box = computeBounds([{ points: seen, closed: true, role: 'artwork' }])!
    const middle = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
    const matches = SEEN_SHAPES.filter(({ mirrored, turnDeg }) => {
      const picture = upright.map(([px, py]) => {
        let p = { x: mirrored ? -px! : px!, y: py! }
        for (let t = 0; t < turnDeg; t += 90) p = { x: -p.y, y: p.x }
        return p
      })
      return picture.every((p) => seen.some((s) => distance(p, { x: s.x - middle.x, y: s.y - middle.y }) < 0.1))
    })
    expect(matches).toHaveLength(1)
    return matches[0]!
  }

  it('sorts out every machine from every starting profile in one go', () => {
    for (const machine of machines) {
      for (const profile of profiles) {
        const fixed = correctOrientation(profile, look(profile, machine))
        expect(look(fixed, machine)).toEqual({ mirrored: false, turnDeg: 0 })
      }
    }
  })

  it('changes nothing when the shape is upright', () => {
    expect(correctOrientation(defaultProfile, { mirrored: false, turnDeg: 0 })).toBe(defaultProfile)
  })

  it('moves size corrections with their axis and clears the pointer correction', () => {
    const profile = parseMachineProfile({
      ...defaultProfile,
      hpgl: { ...defaultProfile.hpgl, scaleAcross: 1.01, scaleFeed: 0.99 },
      origin: { ...defaultProfile.origin, offsetMm: { x: 3, y: 4 } },
    })
    const turned = correctOrientation(profile, { mirrored: false, turnDeg: 90 })
    expect(turned.hpgl).toMatchObject({ scaleAcross: 0.99, scaleFeed: 1.01 })
    expect(turned.origin.offsetMm).toEqual({ x: 0, y: 0 })
  })
})

describe('size correction', () => {
  /** What a machine that is 1% short across and 0.5% long along the feed would cut. */
  const measure = (profile: MachineProfile, sizeMm: number) => {
    const { output } = jobFor(sizeTestCommand(sizeMm), profile)
    const box = computeBounds([{ points: cutsIn(output!.hpgl)[1]!, closed: false, role: 'artwork' }])!
    const swing = 2 * profile.blade.offsetMm
    return { acrossMm: (box.height / 40 - swing) * 0.99, feedMm: (box.width / 40 - swing) * 1.005 }
  }

  it('makes the next cut the right size, and settles after a second try', () => {
    const once = correctSize(defaultProfile, 200, measure(defaultProfile, 200))
    const twice = correctSize(once, 200, measure(once, 200))
    for (const profile of [once, twice]) {
      const { acrossMm, feedMm } = measure(profile, 200)
      expect(acrossMm).toBeCloseTo(200, 1)
      expect(feedMm).toBeCloseTo(200, 1)
    }
  })

  it('leaves old profiles as they were and refuses a wrong units setting', () => {
    const { scaleAcross, scaleFeed, ...old } = defaultProfile.hpgl
    expect([scaleAcross, scaleFeed]).toEqual([1, 1])
    expect(parseMachineProfile({ ...defaultProfile, hpgl: old })).toEqual(defaultProfile)
    expect(() => correctSize(defaultProfile, 200, { acrossMm: 80, feedMm: 80 })).toThrow('scaleAcross')
  })

  it('passes the profile checks, including at full width', () => {
    const value = { ...defaultProfile, hpgl: { ...defaultProfile.hpgl, scaleAcross: 1.02 } }
    const { output, report } = buildCutJob([square(790)], parseRecipe(), value)
    expect(report.hasErrors).toBe(false)
    expect(checkProgram(output!.hpgl, value)).toEqual([])
    const sample = createProject({ kind: 'test-cut', sizeMm: 20, insetMm: 0, levels: 1 })
    expect(checkProfiles([{ fileName: 'a.json', value }], { sample })[0]!.problems).toEqual([])
  })

  it('fits the largest test square on every built-in machine', () => {
    for (const profile of builtInProfiles) {
      expect(jobFor(sizeTestCommand(200), profile).report.diagnostics).toEqual([])
    }
  })
})

describe('dry run', () => {
  const inverted = { ...defaultProfile, axes: { swapXY: true, invertX: true, invertY: true } }

  it.each([['default', defaultProfile], ['inverted', inverted]])('goes round the edge of the cut, blade up: %s', (_, profile) => {
    const { output, toolpath } = buildCutJob([square(10), square(4, 30, 20)], parseRecipe(), profile)
    const dry = compileDryRun(toolpath, profile)!
    expect(dry).toMatch(/^IN;PA;SP1;(PU\d+,\d+;){5}PU0,0;SP0;$/)
    expect(checkProgram(dry, profile)).toEqual([])
    const lap = [...dry.matchAll(/PU(\d+),(\d+)/g)].slice(0, 5).map(([, x, y]) => ({ x: Number(x), y: Number(y) }))
    const cuts = cutsIn(output!.hpgl).slice(1).flat()
    const box = (points: Point[]) => computeBounds([{ points, closed: false, role: 'artwork' }])
    expect(box(lap)).toEqual(box(cuts))
    expect(lap[4]).toEqual(lap[0])
  })

  it('has nothing to do for an empty job', () => {
    expect(compileDryRun([], defaultProfile)).toBeNull()
  })
})
