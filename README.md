# webcut

An open-source vinyl cutting studio that runs entirely in the browser. It turns
SVG artwork into HPGL for USB-serial cutters, with no backend and no install.

**Status:** early development. The cutting engine is complete and tested. The
studio interface and sending jobs to a cutter are not built yet, and the output
has not been tried on a real machine. See [PRD.md](PRD.md) for the plan.

## What works today

- SVG import to millimetre paths, with curves flattened to a set tolerance
- Scaling, rotation, mirroring, step-and-repeat grids, weeding boxes and lines
- Drag-knife blade offset compensation and calibration test cuts
- Cut ordering, and checks for out-of-bounds, open and tiny geometry
- HPGL output driven by a machine profile

## Development

Requires Node.js 22.12 or later.

```sh
npm install
npm run dev        # start the development server
npm run typecheck  # also checks that the engine never uses browser APIs
npm test           # unit tests and golden HPGL snapshots
npm run build      # static site in dist/, served from /webcut/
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

## Machine profiles

Profiles live in `profiles/` and describe cutting width, axis directions, serial
settings, pacing and blade offset. If a test cut comes out mirrored or rotated,
change `axes` in the profile.

## Contributing

Keep code, docs, fixtures and interface text vendor-neutral: no third-party
brand names, product names or logos.

## License

[MIT](LICENSE)
