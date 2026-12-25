/** Built-in artwork: the first-load sample and the test cut. */
import type { Command } from '../core/commands'
import type { ArtworkSource } from '../core/project'
import badge from './sample-badge.svg?raw'

export const SAMPLE_NAME = 'Sample badge'
export const TEST_CUT_NAME = 'Test cut'
export const SWEEP_NAME = 'Blade offset sweep'

export const sampleSource: ArtworkSource = { kind: 'svg', fileName: 'sample-badge.svg', svg: badge }

export const sampleCommand: Command = {
  type: 'load-artwork',
  name: SAMPLE_NAME,
  source: sampleSource,
  layout: {
    grid: { columns: 3, rows: 2, gapXMm: 10, gapYMm: 10 },
    weedBox: { enabled: true, marginMm: 8 },
    placement: { xMm: 180, yMm: 60 },
  },
}

export const testCutCommand: Command = {
  type: 'load-artwork',
  name: TEST_CUT_NAME,
  source: { kind: 'test-cut', sizeMm: 20, insetMm: 1.5, levels: 3 },
  layout: { placement: { xMm: 10, yMm: 10 } },
}

export const sweepCommand = (range: { fromMm: number; toMm: number; steps: number }): Command => ({
  type: 'load-artwork',
  name: SWEEP_NAME,
  source: { kind: 'offset-sweep', sizeMm: 15, ...range },
  layout: { placement: { xMm: 10, yMm: 10 } },
})

/** Where the alignment square should start, on both axes, from the pointer mark. */
export const ALIGNMENT_MM = 10

export const alignmentCommand: Command = {
  type: 'load-artwork',
  name: TEST_CUT_NAME,
  source: { kind: 'test-cut', sizeMm: 20, insetMm: 0, levels: 1 },
  layout: { placement: { xMm: ALIGNMENT_MM, yMm: ALIGNMENT_MM } },
}
