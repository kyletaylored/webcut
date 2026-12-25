# Product Requirements Document: webcut

**Status:** Draft v0.2 (Agent-Ready Spec)  
**Target Platform:** Static Web App (GitHub Pages), Chromium Web Serial API  
**Primary Hardware Profile:** 31.5-inch (800 mm) HPGL vinyl cutter with laser/LED origin pointer over USB-serial  
**License:** MIT

## 1. Problem Statement & Vision
Commercial vinyl-cutting desktop suites often rely on dated UIs, brittle licensing, and opaque spoolers. `webcut` is an open-source, zero-backend, browser-native studio that treats cut jobs as inspectable documents, pairs a visual roll layout canvas with a declarative cut recipe, and streams paced HPGL safely to buffer-constrained cutters.

## 2. Design Principles (Borrowed from Modern Web Tools)
- **Command & Engine Separation:** Every edit and export step maps to explicit, serializable commands rather than hidden widget state.
- **Non-Destructive History:** Operations (import, mirror, grid array, weed border, blade offset compensation) stay editable without re-importing source artwork.
- **Headless / Agent Parity:** Core geometry, diagnostics, and HPGL compilation live in pure TypeScript with zero DOM or Web Serial coupling so unit tests and coding agents can verify them deterministically.
- **Dual Inspection:** Contextual top status/diagnostics paired with a visual roll viewport and a read-only recipe/HPGL preview drawer.
- **IP & Trademark Hygiene:** Keep all code, docs, tests, UI copy, and machine profiles strictly vendor-neutral. Do not use third-party product names, brand logos, or copyrighted assets in the repository.

## 3. UI & Stack Decisions
- **UI Baseline:** Batteries-included component kit (**Mantine UI** + **Vite** + **React** + **TypeScript** + **Vitest**).
- **Canvas & Geometry:** Pure TypeScript/SVG/Canvas viewport + deterministic polyline flattening, polygon offsetting, and HPGL compilation.
- **Hardware I/O:** Browser Web Serial API (`navigator.serial`) with chunked streaming, configurable baud/flow control, progress telemetry, and abort support.

## 4. Workspace Layout
- **Top Bar:** Project title, undo/redo, quick calibration cut, serial connection status & port picker, simulate, export `.hpgl`, and cut job trigger.
- **Left Tool Rail:** Select/transform, step-and-repeat grid, mirror toggle, weeding box/line tool, inspect.
- **Center Viewport:** 31.5-inch (800 mm) roll mat with pan/zoom, origin marker, cut-order overlay, and simulation scrubber (travel vs. cut moves).
- **Right Inspector Drawer:** Job tab (profile, roll width, mirror, copies, weed margin, blade offset in mm, pacing), Recipe tab (JSON recipe + HPGL chunk preview), Diagnostics tab (open paths, micro-segments, bounds warnings).
- **Bottom Status Bar:** Live TX byte count, chunk pacing readout, abort/error log trigger.

## 5. Repository Structure
```text
webcut/
├── PRD.md
├── LICENSE
├── index.html
├── vite.config.ts
├── .github/workflows/deploy.yml
├── profiles/
│   └── hpgl-31in-laser-usb.json
└── src/
    ├── app/
    │   ├── App.tsx
    │   └── store.ts
    ├── ui/
    │   ├── TopBar.tsx
    │   ├── ToolRail.tsx
    │   ├── MatViewport.tsx
    │   ├── InspectorDrawer.tsx
    │   ├── CutSimulatorModal.tsx
    │   └── SerialConnectDialog.tsx
    ├── core/
    │   ├── recipe.ts
    │   ├── svgImport.ts
    │   ├── layout.ts
    │   ├── bladeOffset.ts
    │   ├── pathOptimize.ts
    │   └── diagnostics.ts
    ├── drivers/
    │   ├── driver.ts
    │   ├── hpgl.ts
    │   ├── profiles.ts
    │   └── webSerial.ts
    └── test/
        ├── fixtures/
        └── *.test.ts
```

## 6. Functional Requirements & Acceptance Criteria
1. **SVG Import & Normalization:** Imports multi-shape SVGs, normalizes to millimeters, flattens curves within a configurable tolerance, and reports bounds.
2. **Layout & Weeding:** Supports step-and-repeat grids, horizontal mirror for heat-transfer media, and non-destructive weeding boxes/lines.
3. **Blade Offset & Calibration:** Implements deterministic drag-knife swivel compensation plus a built-in test-cut generator (e.g., nested squares/diamonds).
4. **Cut Simulation & Diagnostics:** Previews cut order and travel moves; flags out-of-bounds geometry, unclosed paths, and tiny segments before cutting.
5. **Paced Web Serial Streaming:** Streams HPGL in bounded chunks with progress %, pause/abort handling, and clear unsupported-browser messaging.
6. **GitHub Pages Build:** `npm run build` outputs a static `dist/` bundle configured for `/webcut/` base routing.

## 7. Milestones
- **M0:** Repo bootstrap, Mantine + Vite + TS + Vitest, GitHub Actions Pages deploy, `profiles/hpgl-31in-laser-usb.json`.
- **M1:** Core schemas, geometry/layout math, blade offset, path optimizer, HPGL compiler, and golden Vitest snapshots.
- **M2:** Mantine studio shell, mat viewport, inspector drawer, undo/redo store, `.webcut.json` save/load.
- **M3:** Cut simulator modal, diagnostics linter, calibration cut generator.
- **M4:** Web Serial chunked spooler, flow-control toggles, abort handling, `.hpgl` export fallback.
