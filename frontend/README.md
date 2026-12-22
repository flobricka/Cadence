# Cadence frontend

Vite + React + TypeScript SPA.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server with `/api` proxy to FastAPI |
| `npm run demo` | The interface on invented sample data (`demo/`), no backend |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests |
| `npm run build` | Production build to `dist/` |

## Visual system

The subject is a running track, coloured like the flat fields of Munich 1972.

- **Fields.** Each section owns one colour, set by `data-section` on `<html>` and used only behind the header and the top of the page: sky (Overview), orange (Races), lawn (Activities), sun (Plan), silver (Settings). Below it, pages are plain.
- **Marks.** `--mark-run` orange, `--mark-ride` blue, `--mark-other` grey. Run and ride are separable with colour-vision deficiency in both themes. `--target` yellow always means a goal or a line to cross.
- **Type.** One family, Archivo, using its width axis: slightly wide for headings, condensed for numbers.
- **Headings state what the data says** and are computed from it. Never write a fixed claim into a heading.
- **Year track.** `lib/stadium.ts` holds the geometry. A lap starts at the finish line and runs anticlockwise, like a real one.

All tokens are in `src/styles/tokens.css`.
