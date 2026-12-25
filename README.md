# webcut

An open-source vinyl cutting studio that runs entirely in the browser. It turns
SVG artwork into HPGL for USB-serial cutters, with no backend and no install.

**Status:** early development. The studio, simulator and serial streaming are
built and tested in software, but the output has not been tried on a real
machine. Make a test cut on scrap material first. See [PRD.md](PRD.md) for the
plan.

## What it does

- Imports SVG artwork, by picker or drag and drop, as millimetre paths
- Lays it out on an 800 mm roll: drag, scale, rotate, mirror, repeat in a grid,
  and add weeding boxes and lines, all with undo
- Compensates for the drag-knife blade offset and makes calibration test cuts
- Checks for out-of-bounds, unclosed and tiny geometry
- Simulates the job in the exact order the machine will run it
- Streams paced HPGL to a USB-serial cutter, or exports an `.hpgl` file
- Saves projects as `.webcut.json` files

Connecting a cutter needs a desktop browser with Web Serial, on a page served
over HTTPS or from localhost. Everything else works in any modern browser.

Stop ends the transfer and lifts the blade, but the cutter still finishes moves
it has already received. Use the cutter's own controls in an emergency.

### How the mat is drawn

The mat is seen from the front of the machine. The origin is at the front right,
with X running left across the roll and Y running back along the feed.

## Development

Requires Node.js 22.12 or later.

```sh
npm install
npm run dev        # start the development server
npm run typecheck  # also checks that the engine never uses browser APIs
npm test           # unit tests and golden HPGL snapshots
npm run build      # static site in dist/, served from /webcut/
npm run preview    # serve that build at http://localhost:4173/webcut/
```

Golden snapshots in `src/test/golden/` record exact machine moves. If one
changes, check the difference before updating it with `npx vitest run -u`.

## Using the engine

```ts
const artwork = importSvg(svgSource)
const recipe = parseRecipe({ grid: { columns: 3 }, weeding: { box: { enabled: true } } })
const job = buildCutJob(artwork.polylines, recipe, defaultProfile)

if (!job.report.hasErrors) console.log(job.output?.hpgl)
```

To compile a saved project exactly as the studio does, use `parseProject`,
`loadArtwork` and `buildProjectJob` from `src/core/project.ts`. The studio turns
artwork by half a turn so that it reads upright from the front of the machine.

## Machine profiles

Profiles live in `profiles/` and describe cutting width, axis directions, serial
settings, pacing and blade offset. If a test cut comes out mirrored or rotated,
change `axes` in the profile.

## Contributing

Keep code, docs, fixtures and interface text vendor-neutral: no third-party
brand names, product names or logos.

## License

[MIT](LICENSE)
