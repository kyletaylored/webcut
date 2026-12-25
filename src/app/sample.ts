/** Built-in artwork: the first-load sample and the test cut. */
import type { Command } from '../core/commands'
import type { ArtworkSource } from '../core/project'
import badge from './sample-badge.svg?raw'

export const SAMPLE_NAME = 'Sample badge'
export const TEST_CUT_NAME = 'Test cut'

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
