# emf.odata.ui

A query workbench for OData v4 services: read `$metadata`, pick an entity set,
shape `$select` / `$expand` / `$filter` / `$orderby` / `$top` / `$skip`, read
the result as a table, copy the query URL. Read-only by construction.

- **Paths through links.** Filter and sort can name properties behind to-one
  navigation properties (`Category/CategoryName`, two steps deep, cycles cut).
  To-many links have no single value; they can be expanded, and filtered with
  `any`/`all` in the raw expression field.
- **`$expand` with its own `$select`.** A to-one link spreads into columns
  (`Supplier/Country`); a to-many link shows its number of entries and
  unfolds them beneath the row as a table of their fields ("alle aufklappen"
  for the whole page).
- **Grouping via `$apply`.** Group by paths, aggregate (sum, mean, min, max,
  distinct count) and count rows per group; the conditions go into the
  pipeline as `filter(…)` *before* the grouping, sorting follows the grouped
  paths and result columns. Offered only where the set answers `$apply`:
  announced via `Aggregation.ApplySupported`, or found out with one probe
  request per set (`$apply=aggregate($count as n)`) — Fennec OData can
  aggregate but does not announce it.
- **Follow links from a row.** Each row offers its navigation properties; a
  click queries `Customers('ALFKI')/Orders`, breadcrumbs lead back. Keys are
  built from the row (composite ones too), and a `$select` always keeps the
  key so rows stay followable. A path ending in a single entity offers only
  columns and links — OData allows nothing else there.
- **CSV export** of the page or of all pages (up to 10 000 rows):
  semicolon-separated, UTF-8 with BOM, the columns the table shows.
- **`$metadata` from a file**, for a service that blocks the browser: queries
  are built against it and opened in a new tab, which no CORS policy stops.
- **Bar chart for grouped results**, next to the table: one bar per group,
  one measure at a time, in the host's accent.
- **Model diagram** (`odata.diagram`): the entity types and their links,
  drawn with Vue Flow in the look of Gene's atlas diagram. Loading a service
  opens the **overview** — every type with its fields and links, linked
  types near each other, unlinked ones (views) in a block below, up to 200
  types. If the whole only fits at an unreadable size it starts readable at
  the top left with a minimap; "Felder" off shows names, sets and counts only. A click on a box shows that type with its
  fields and neighbours; a click on an entity set opens it in the query.
- **Inputs by type.** Date, date-time, time, number, yes/no and enum values get
  matching fields; a date-time without zone is taken as the browser's local
  time and sent as UTC.

It ships as **TSM bundles** ([`@eclipse-daanse/tsm`](https://www.npmjs.com/package/@eclipse-daanse/tsm))
that load into three hosts:

| Host | Bundles | Where it shows |
|---|---|---|
| Standalone app (`app/`) | `odata.core`, `odata.query` (+ `odata.diagram`) | its own page, query state in the URL |
| [Gene](https://github.com/eclipse-daanse/org.eclipse.daanse.gene) | + `odata.gene` (pulls in `odata.diagram`) | activity "OData", workbench as a tab |
| XDP UI | + `odata.xdp` (+ `odata.diagram`) | view `/odata` in the menu |

## Bundles

```
odata.core    no UI, no shared libraries
  └─ service odata.client     $metadata (CSDL JSON or XML), query URLs, requests
odata.query   needs vue
  └─ service odata.workbench  the workbench as a ready-bound Vue component
odata.diagram needs vue — carries Vue Flow (bundled; neither host shares it)
  └─ service odata.diagram    entity types and links as a diagram; optional for odata.query
odata.gene    needs vue — Gene perspective, navigator and tab
odata.xdp     needs vue — registers an xdp.view
```

**One build, every host.** Shared libraries are rewritten to
`__tsm__.require(…)`. Gene registers its libraries into the runtime itself; the
XDP UI's `platform.vue` registers its import-map instances. A bundle therefore
asks only for what *both* provide in compatible versions — `vue` — and for
nothing else: vue-router is 4 in Gene and 5 in XDP, PrimeVue exists only in
Gene.

**No bundle imports another.** A sibling's *types* may be imported (they
vanish); its code is reached through its service. `scripts/build-bundles.mjs`
fails the build if code of another package was copied in, or if vue was
bundled.

**Theming.** The workbench takes its colours from the host: XDP's tokens
(`--accent`, `--ink`, …), then PrimeVue's in Gene (`--p-primary-color`, …),
then plain defaults. See `packages/odata.query/src/workbench.css`. With the
class `oq--xdp` the workbench also takes XDP's controls — buttons, inputs,
chips, cards, the list table (`packages/odata.query/src/xdp.css`). The XDP view
and the standalone app set it; the app brings XDP's tokens and page frame
itself (`app/src/app.css`), dark by default with a light switch.

## Develop

```bash
npm install          # .npmrc sets legacy-peer-deps, see the comment there
npm test             # core: metadata parsing, URL and literal building
npm run dev          # builds the bundles, then the app on http://localhost:5174
npm run build        # typecheck, bundles, app → app/dist (bundles in app/dist/bundles)
```

After changing a package, `npm run bundles` rebuilds `dist/bundles/`; the dev
app serves them from there.

### Open a service by link

```
/?service=https://services.odata.org/V4/Northwind/Northwind.svc
/?service=<root>&set=Products          # straight into an entity set (the DCAT viewer links like this)
/?service=<root>&query=<json>          # a complete query — written back on every change
```

## Use in Gene

Serve the repository (`npm run serve:bundles` → `http://localhost:5399`, or a
deployed container's `/bundles`) and add it to Gene's `config.xmi`:

```xml
<pluginRepositories id="odata" name="emf.odata.ui" url="http://localhost:5399" enabled="true" priority="20"/>
<startupModules>odata.gene</startupModules>
```

`odata.gene` depends on `odata.query`, `odata.diagram` and Gene's
`ui-perspectives`; the loader pulls the rest in.

> **Known Gene limitation:** Gene's `gene-app` maps the tab in front to a
> navigator with a fixed rule — `model-atlas` for the atlas tab, `explorer`
> for every other one (`folgeNavigatorDemTab` in `packages/gene-app/src/App.vue`).
> So when the OData tab comes forward, the sidebar flips back to the Explorer
> instead of showing the "OData-Dienste" navigator. The workbench in the tab
> is fully usable (it has its own service field). The fix belongs in Gene:
> look up the perspective whose `defaultLayout.center` contains the tab id.

## Use in the XDP UI

The XDP launcher reads one repository, `/bundles`. Copy `odata.core`,
`odata.query`, `odata.diagram` and `odata.xdp` from `dist/bundles/` next to the XDP bundles and
add their ids to its `index.json`. The view registers under `view: 'odata'`,
so it lives at `/odata`.

## CORS

Requests go straight from the browser to the OData service — there is no
proxy. The service must allow the page's origin:

- Fennec OData (`eclipse-fennec/emf.odata`): `odata.cors.origin` (`*` or an allowlist).
- Only `Accept` is sent. Any other header (`OData-MaxVersion` included) would
  make the request preflighted, and many services refuse the preflight
  (services.odata.org answers `OPTIONS` with 501).

A refused request shows as "Keine Antwort — … (CORS)".

## Deploy

```bash
docker build -f deploy/Dockerfile -t emf.odata.ui .
docker run -p 8080:80 emf.odata.ui
```

The container serves the app at `/` and the bundles at `/bundles/` with
`Access-Control-Allow-Origin: *` — it is the plugin repository for Gene and
XDP at the same time.

## License

[EPL-2.0](LICENSE)
