# Changelog

All notable changes to webcut are listed here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
[CONTRIBUTING.md](CONTRIBUTING.md) explains how both are used here.

## [Unreleased]

## [0.3.1] - 2026-12-27

### Fixed

- The tour starts from the same view wherever you choose it, and waits for you if you open something else along the way, so it no longer points at the wrong place

## [0.3.0] - 2026-12-26

### Added

- A short tour of the studio, offered on the first visit and always in the menu beside the project name
- A page of [questions and answers](https://kyletaylored.com/webcut/faq/)
- Added circles and rectangles can be moved, resized and turned on the mat with the mouse, or nudged with the arrow keys
- **Show one copy** hides the other copies while you edit, and leaves the job unchanged
- A right-click menu on the mat
- Rotation for added shapes, and a button to duplicate one
- Delete removes the selected edits

### Changed

- The Edit tab lists edits like layers, newest on top of the imported artwork, with the settings of each folded away. The tab shows how many there are, and a new edit opens there
- A shape used by a later edit, such as the circle behind a cutout, can still be selected and moved
- Projects with added shapes that are saved in this version do not open in v0.2.0 or earlier. Older projects still open here

### Fixed

- Moving or resizing a shape past the edge of the artwork no longer pushes the rest of the job along the mat

## [0.2.0] - 2026-12-25

### Added

- A [guide](https://kyletaylored.com/webcut/guide/) to preparing artwork, calibrating a cutter and sending a job, linked from the status bar and the About dialog
- An icon, and a title and picture when a link to webcut is shared
- A short description of webcut while the studio loads, or when scripts are off
- A sitemap and an `llms.txt` summary, so that search engines and AI assistants can describe webcut correctly

## [0.1.0] - 2026-12-25

The first tagged release, and the baseline for later entries. The output has
been tested in software only, not on a real cutter.

### Added

- Import of SVG artwork, and outline tracing of PNG, JPEG and WebP images with a die-cut border
- Artwork editing: combine paths, add outlines and shapes, move, scale, rotate and mirror, with undo
- Layout on a roll or sheet: grids, close packing, weeding boxes and lines
- Named layers cut in ordered passes, each with its own mirror, blade offset and operator note
- HPGL output with drag-knife offset compensation, and a short cut that points the blade before each pass
- Diagnostics for out-of-bounds, unclosed and tiny geometry
- Cut simulator that follows the exact machine order
- Paced sending to a USB-serial cutter, with an optional blade-up dry run, and `.hpgl` export
- Machine profiles with import, export and calibration of direction, size, pointer and blade offset
- Projects saved as `.webcut.json` files or shared as a link
- The version in the status bar, and an About dialog

[Unreleased]: https://github.com/kyletaylored/webcut/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/kyletaylored/webcut/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/kyletaylored/webcut/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kyletaylored/webcut/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kyletaylored/webcut/releases/tag/v0.1.0
