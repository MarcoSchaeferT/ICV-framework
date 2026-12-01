# ICV — Repository & Engineering Rules

Check the current source before documenting or changing a contract: implementation, route registration, configuration, and tests take precedence over older guides. If they disagree, fix the guide or report the implementation gap instead of assuming behavior.

## Core engineering practices

- When changing code, types, or schemas, update all call sites directly instead of adding coercion helpers or backwards-compatibility shims. Public HTTP APIs, persisted database schemas, and routes may also be updated when needed or best practice—call out breaking impacts, align `backend/API_docs/*.yml`, tests, and docs, and confirm before making destructive schema/data changes.
- Before adding UI or documentation markup, search for the existing pattern in the repository and extend it rather than creating a parallel implementation.
- **Check built-in capabilities before writing custom logic:** Before adding custom layout, sizing, formatting, or workaround code, inspect the installed library's own API/types (e.g., Recharts `interval`/`minTickGap`, Radix `collisionPadding`, Leaflet/CSS primitives) and the existing component's implementation so you don't reinvent behavior that is already built in or merely disabled by an existing override.
- Extract repeated browser-observer plumbing (e.g., `useObservedWidth` in `src/app/hooks/`) into shared hooks, consolidate multi-action state maps into a `useReducer` with a single stable `dispatch`, and keep complex pointer/keyboard interaction logic in dedicated hooks (e.g., `usePanelResize`) with lookup tables rather than bloating presentation components.
- For standard UI primitives (dialogs, popovers, selects, dropdowns, tabs, alerts, badges, switches, and form controls), use `shadcn/ui` components under `src/components/ui` (and the `shadcn` skill) rather than replacing them with raw HTML primitives (such as native `<dialog>`, Popover API, or customizable `<select>`) from `modern-web-guidance`. Use `modern-web-guidance` for CSS layout, web performance (CWV), browser APIs, accessibility details, and custom visualization UI outside `src/components/ui`.
- Keep unrelated local changes intact.

## Architecture and tech stack

- Read `package.json`, `backend/requirements.txt`, and lockfiles for exact versions. Core stack: Next.js App Router, React, TypeScript, Tailwind CSS, Flask, Gunicorn, PostgreSQL (`psycopg` v3 / `psycopg-pool`), Redis ( icv-redis`), Leaflet, D3, Recharts, Mol*, and `next-intl`.
- Keep routes/composition under `src/app`, visualizations under `src/components/plots`, and cross-view state under `src/components/contexts`. `src/framework/index.ts` is the TypeDoc barrel; application modules import from owning files.
- Production maps use Leaflet (`src/components/plots/maps/LeafD3Map.tsx` combines Leaflet, D3, and a deck.gl WebGL2 canvas overlay with automatic Canvas 2D fallback for spatial grids—do not describe it as canvas-tile-only).
- Backend runs Python 3.12 via `backend/.venv` with `pip` and `backend/requirements.txt` (not `uv` or Poetry). Backend tests in `backend/tests/` use `unittest` (not `pytest`); frontend contract tests in `tests/frontend/` use `node:test`.

## Frontend data access, state, and UI quality

- Build Flask URLs through `apiRoutes` (`src/app/api_routes.ts`); Next.js proxies `/api/*` to Flask. The main DB read route is `/api/getDataFromDB` (requires `relationName`; other params/shapes vary by task—check the route, validation model, and `backend/API_docs/*.yml`).
- Use `useGetJSONData(url, isAllowed)` for cacheable JSON reads; check `src/app/hooks/useFetchAndCache.tsx` for current TTL, LRU bounds, in-flight deduplication, and abort semantics. Mutations, streams, and assets may use dedicated paths.
- Distinguish the standard `dbDATA` envelope from task-specific payloads—especially `responseFormat=map-grid-v2` (`ICVGRID2` binary TypedArrays with `part=geometry|values|full`). Always verify geometry coordinate order against producer and consumer code.
- Keep transient pointer movement out of shared React context. Use `InterfaceContext` for coordinated cross-view selections with explicit opt-in props; check the current sync/debounce implementation rather than assuming fixed delays.
- Keep units, provenance, scale domains, and missing-value semantics visible in charts and maps (never equate missing data with zero). Provide keyboard access, visible focus, meaningful labels, WCAG 2.2 target sizes (`>= 24×24px`) and UI contrast (`>= 3:1`), and non-color routes to essential information; test map overlay pointer behavior in the actual component.
- Swapy moves `[data-swapy-item]` nodes between `[data-swapy-slot]` containers and clears descendant inline `style.transform` after FLIP animations: card-owned controls must target the live host slot (`closest('[data-swapy-slot]')` / `SwapyGridContext`), and transform-dependent visualizations (such as Leaflet panes via `useMapResize`) must resync after swap animations settle. Check existing overlay/legend chrome before adding wrapper backgrounds, and use `min-w-0` + `overflow-clip` to prevent flex/grid clipping.
- Bound expensive requests and rendering work where limits exist, and explain any intentionally unbounded request.

## Backend, database, and OpenAPI contracts

- Use parameterized SQL values and `psycopg.sql.Identifier` for dynamic identifiers.
- Distinguish process-local caches/pools from cross-worker Redis coordination ( icv-redis`), including fallback behavior and worker-visibility limits when Redis is unavailable.
- `backend/API_docs/*.yml` is the source of truth for public Flask HTTP contracts. Flasgger runs with `swagger: "2.0"` (`uiversion: 2` in `backend/index.py`), while existing YAML specs use a hybrid Swagger 2.0 / OpenAPI 3.0 style parsed by `scripts/generate-python-api-docs.py`—match neighboring YAML files, keep them aligned with route code, and avoid duplicating full HTTP schemas in docstrings.
- Document upload flows as implemented (request streaming, upload ID creation, background processing, progress polling, cleanup, cache invalidation, error/cancellation) and keep ENSO columns/reference periods aligned with `backend/routes/processData/enso_schema.py`.
- Treat `backend/tests/` fixtures as edge-case checks, not production guarantees unless enforced by implementation.

## Documentation and MDX

- **Do not update documentation automatically on coding tasks:** Unless explicitly requested, do not edit MDX/guide files or run `npm run docs:api` / `npm run docs:check` (which regenerates `content/docs/developer-guide/api/*`) during code-only tasks; verify TypeScript/TSDoc with `npx tsc --noEmit` and `npm run lint:tsdoc` instead.
- Read `content/docs/developer-guide/maintaining-documentation.mdx` before editing docs, MDX, TSDoc, or Python docstrings.
- **Do not conflate surfaces:** `next-intl` (`messages/{en,de}.json`) handles app UI labels; `content/docs` is the **English-only** Fumadocs portal (`src/lib/docs-i18n.ts`, navigation in `meta.json`, non-English portal routes permanently redirect to `/en/docs/...`); `messages/markdown` is the legacy **EN/DE** in-app quick docs rendered at `/[locale]/docs` (update both `_en.mdx` and `_de.mdx`; verify locale-switching links via `src/cutomMDXlink.js`).
- **Never edit generated API docs manually:** `content/docs/developer-guide/api/typescript/*` (TypeDoc) and `content/docs/developer-guide/api/python/*` (`scripts/generate-python-api-docs.py`) are generated via `npm run docs:api`.
- Check `src/mdx-components.tsx` and `source.config.ts` before adding custom MDX presentation code. Use GitHub alerts (`> [!NOTE]`) in `messages/markdown` and `<Callout>` in `content/docs`—never hand-roll callout `<div>`/`<aside>` boxes.

## Build, test, and verification

- **Regenerate API docs (TS + Python):** `npm run docs:api`
- **Docs, TypeScript & TSDoc check:** `npm run docs:check`
- **Lint:** `npm run lint`
- **Frontend contract tests:** `node --test tests/frontend/*.test.mjs`
- **Backend tests (`unittest`):** `./backend/.venv/bin/python -m unittest discover -s backend/tests` (`backend\.venv\Scripts\python.exe` on Windows)
- **Next.js / MDX build:** `npx next build` (`npx.cmd next build` in PowerShell) or `npm run build` (runs `docs:api` first)
- Keep documentation-only changes free of runtime behavior changes, run the relevant checks (`npm run docs:check`, affected tests, and Next.js build for shared MDX/link changes), and inspect the diff for unintended churn.
