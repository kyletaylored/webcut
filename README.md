# webcut

An open-source vinyl cutting studio that runs entirely in the browser. It turns
SVG artwork into HPGL for USB-serial cutters, with no backend and no install.

**Status:** early development. The studio, simulator and serial streaming are
built and tested in software, but the output has not been tried on a real
machine. Make a test cut on scrap material first. See [PRD.md](PRD.md) for the
plan.

[Open the studio](https://kyletaylored.com/webcut/) or
[read the guide](https://kyletaylored.com/webcut/guide/). There are also
[questions and answers](https://kyletaylored.com/webcut/faq/).

## What it does

- Imports SVG artwork, by picker or drag and drop, as millimetre paths
- Traces the outline of a PNG, JPEG or WebP image and adds a die-cut border
- Combines paths (union, subtract, intersect) and adds outlines and shapes,
  without changing the imported artwork
- Packs copies closely on the roll or a sheet, by bounding box or true outline
- Cuts named layers in ordered passes, each with its own mirror, blade offset
  and note for the operator
- Lays artwork out on the roll: drag, scale, rotate, mirror, repeat in a grid,
  and add weeding boxes and lines, all with undo
- Compensates for the drag-knife blade offset and makes calibration test cuts,
  including a sweep of blade offsets
- Points the blade with a short cut beside the job, so the first corners are clean
- Keeps your own machine profiles, with import, export and calibration for
  direction, size, pointer and blade offset
- Sends a dry run around the edge of the job with the blade up
- Checks for out-of-bounds, unclosed and tiny geometry
- Simulates the job in the exact order the machine will run it
- Streams paced HPGL to a USB-serial cutter, or exports an `.hpgl` file
- Saves projects as `.webcut.json` files, or shares small ones as a link

Connecting a cutter needs a desktop browser with Web Serial, on a page served
over HTTPS or from localhost. Everything else works in any modern browser.

Stop ends the transfer and lifts the blade, but the cutter still finishes moves
it has already received. Use the cutter's own controls in an emergency.

### Before the first cut

Open **Manage and calibrate** under Job, and work through the tabs in this order
on scrap material:

1. **Direction** cuts a shape that looks different from every side. Pick the
   picture that matches, and the profile's origin corner and axes are set for you.
2. **Size** cuts a square to measure, and corrects each direction separately.
3. **Pointer** makes up for the gap between the pointer and the blade.
4. **Blade offset** cuts the same shapes with a range of offsets to compare.

**Dry run** in the Send Cut dialog shows where any job will land. The
cutter receives it in an instant, so only its own controls can interrupt it.

Each pass starts with a short straight cut in the margin between the origin and
the job. It turns the blade to a known direction. If there is no room for it,
Diagnostics says so. Turn it off with **Point the blade before cutting**.

### How the mat is drawn

The mat is seen from the front of the machine, with the origin in the corner set
by the machine profile. X is the distance across the roll from that corner, and Y
is the distance along the feed.

### Editing artwork

Added shapes, outlines and combined paths are listed under **Edit**, newest on
top, over the imported file, which never changes. Unfold an entry for its
settings, or drag, resize and turn a shape on the mat. A shape that a later edit
used up can still be selected in the list and moved. Right-click the mat for the
same tools.

**Show one copy** hides the other copies and the weeding lines while you work.
It only changes the view: the job, its export and its HPGL stay the same. The
rulers then measure from the middle of the artwork.

### Cutting in passes

Every pass is measured from the same origin, so leave the origin alone between
passes. **Send Cut** offers one pass at a time and shows its note. An exported
file can mark passes with HPGL comments. Those are never sent to a cutter,
because some machines reject them.

### Sharing

A share link holds the whole project after the `#`, which browsers do not send
to the server. Projects that need more than 8,000 characters are saved as a file
instead. Your own machine profiles are not part of the link.

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl or Cmd + Z | Undo |
| Ctrl or Cmd + Shift + Z, Ctrl or Cmd + Y | Redo |
| F | Fit the job in view |
| Shift + F | Fit the full roll width |
| S | Start or leave the simulation |
| I | Show one copy to edit, or go back to the whole job |
| Arrows | Move the selected shape, or the job, by 1 mm. With Shift, 10 mm |
| Delete | Remove the selected edits |
| Esc | Stop the transfer, close the tour, clear the selection, or leave the one-copy view |

## Development

Requires Node.js 22.12 or later.

```sh
npm install
npm run dev        # start the development server
npm run typecheck  # also checks that the engine never uses browser APIs
npm test           # unit tests and golden HPGL snapshots
npm run check:profiles  # compile sample projects for every machine profile
npm run build      # static site in dist/, served from /webcut/
npm run preview    # serve that build at http://localhost:4173/webcut/
```

Golden snapshots in `src/test/golden/` record exact machine moves. If one
changes, check the difference before updating it with `npx vitest run -u`.

## Using the engine

```ts
const artwork = importSvg(svgSource)
// Use prepareArtwork(artwork.polylines, recipe) first if the recipe has edits or layers.
const recipe = parseRecipe({ grid: { columns: 3 }, weeding: { box: { enabled: true } } })
const job = buildCutJob(artwork.polylines, recipe, defaultProfile)

if (!job.report.hasErrors) console.log(job.output?.hpgl)
```

To compile a saved project exactly as the studio does, use `parseProject`,
`loadProjectArtwork` and `buildProjectJob` from `src/core/project.ts`. The studio turns
artwork by half a turn so that it reads upright from the front of the machine.

## Machine profiles

Profiles live in `profiles/` and describe cutting width, origin corner, axis
directions, serial settings, pacing, blade offset, pointer offset and size
correction. They are
starting points for generic machines, so check them against your cutter's manual.
If a cut comes out mirrored or rotated, use the direction test.

In the studio, **Manage and calibrate** edits, imports and exports profiles. Your
changes stay in the browser's storage.

The format is described by `profiles/schema/cutter-profile.schema.json`. After
changing the schema in `src/core/recipe.ts`, regenerate that file with
`npm run check:profiles -- --write-schema`. To check your own profile, pass its
path: `npm run check:profiles -- my-cutter.json`.

## Pages and search

The build has the studio, a guide in `guide/index.html` and answers to common
questions in `faq/index.html`. Those two are plain HTML styled by
`src/ui/page.css`, because many crawlers and AI assistants do not run scripts.
When you add a page or change what webcut can do, update these with it:

- the title, description and canonical address in the page's own `<head>`
- `public/sitemap.xml`, which lists every page
- `public/llms.txt`, a short summary for AI assistants

The tour for new users is in `src/app/tour.ts`. Each step points at the element
with that `data-tour` name, so keep the attribute when you move a control.

Tests check that they agree. `robots.txt` only works at the root of a domain, so
it cannot be set from this repository.

## Contributing and releases

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to propose a change, make a
release and deploy the site. [CHANGELOG.md](CHANGELOG.md) lists what changed in
each version. The studio shows its version in the status bar and in **About
webcut**.

## License

[MIT](LICENSE)
