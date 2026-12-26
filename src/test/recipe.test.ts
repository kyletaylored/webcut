import { describe, expect, it } from 'vitest'
import profileJson from '../../profiles/hpgl-31in-laser-usb.json'
import { parseMachineProfile, parseRecipe, ValidationError } from '../core/recipe'
import { defaultProfile, findProfile } from '../drivers/profiles'

describe('recipe', () => {
  it('fills in every default', () => {
    expect(parseRecipe()).toMatchInlineSnapshot(`
      {
        "blade": {
          "alignStart": true,
          "compensate": true,
          "offsetMm": null,
          "overcutMm": 0.5,
        },
        "edits": [],
        "grid": {
          "columns": 1,
          "gapXMm": 5,
          "gapYMm": 5,
          "rows": 1,
        },
        "import": {
          "chordToleranceMm": 0.025,
        },
        "layers": [
          {
            "id": "artwork",
            "name": "Artwork",
            "paths": [],
          },
        ],
        "name": "Untitled job",
        "nest": {
          "copies": 1,
          "enabled": false,
          "method": "contour",
          "rotate": true,
          "separateParts": false,
          "sheetLengthMm": null,
          "spacingMm": 3,
        },
        "optimize": {
          "mergeCollinear": true,
          "mergeToleranceMm": 0.005,
          "reorder": true,
        },
        "passes": [],
        "placement": {
          "xMm": 1,
          "yMm": 1,
        },
        "profileId": "hpgl-31in-laser-usb",
        "schemaVersion": 1,
        "transform": {
          "mirrorX": false,
          "rotateDeg": 0,
          "scaleX": 1,
          "scaleY": 1,
        },
        "weeding": {
          "box": {
            "enabled": false,
            "marginMm": 3,
            "scope": "job",
          },
          "lines": {
            "betweenColumns": false,
            "betweenRows": false,
          },
        },
      }
    `)
  })

  it('reads recipes saved before edits, nesting, layers and passes existed', () => {
    const { edits, nest, layers, passes, ...old } = parseRecipe({ grid: { columns: 3 } })
    expect(parseRecipe(old)).toEqual({ ...old, edits, nest, layers, passes })
  })

  it('survives a JSON round trip', () => {
    const recipe = parseRecipe({ grid: { columns: 3 }, blade: { offsetMm: 0.3 } })
    expect(parseRecipe(JSON.parse(JSON.stringify(recipe)))).toEqual(recipe)
  })

  it.each([
    [{ grid: { columns: 0 } }, 'grid.columns'],
    [{ grid: { columns: 1000, rows: 1000 } }, 'copies'],
    [{ transform: { scaleX: -1 } }, 'transform.scaleX'],
    [{ blade: { offsetMm: Number.NaN } }, 'blade.offsetMm'],
    [{ weedBox: true }, 'weedBox'],
    [{ schemaVersion: 2 }, 'schemaVersion'],
    [{ passes: [{ id: 'a', name: 'A', layers: ['border'] }] }, 'There is no layer "border"'],
    [{ layers: [] }, 'layers'],
    [{ layers: [{ id: 'weeding', name: 'Mine' }] }, 'built in'],
    [
      { edits: [{ type: 'outline', id: 'e1' }, { type: 'outline', id: 'e1' }] },
      '"e1" is used twice',
    ],
    [{ edits: [{ type: 'boolean', id: 'e1', op: 'union', paths: ['p0'] }] }, 'edits.0.paths'],
  ])('rejects %j and names the problem', (input, text) => {
    expect(() => parseRecipe(input)).toThrow(ValidationError)
    expect(() => parseRecipe(input)).toThrow(text)
  })
})

describe('machine profile', () => {
  it('ships the documented defaults', () => {
    expect(defaultProfile.media.cuttingWidthMm).toBe(800)
    expect(defaultProfile.origin.alignment).toBe('laser')
    expect(defaultProfile.hpgl.unitsPerMm).toBe(40)
    expect(defaultProfile.serial.baudRate).toBe(9600)
    expect(defaultProfile.serial.supportedFlowControls).toEqual(['none', 'hardware'])
    expect(defaultProfile.streaming).toEqual({ chunkSizeBytes: 64, interChunkDelayMs: 35 })
    expect(defaultProfile.blade.offsetMm).toBe(0.25)
    expect(findProfile(parseRecipe().profileId)).toBe(defaultProfile)
    expect(findProfile('missing')).toBeUndefined()
  })

  it('rejects a baud rate the machine does not list', () => {
    const bad = { ...profileJson, serial: { ...profileJson.serial, baudRate: 12345 } }
    expect(() => parseMachineProfile(bad)).toThrow('serial.baudRate')
  })
})
