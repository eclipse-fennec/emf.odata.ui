/**
 * Turns a `QueryState` into an OData URL.
 *
 * Read-only by construction: only system query options of a GET are built.
 * Values are encoded per the Edm type of their property, so a user typing
 * `O'Brien` or `2024-01-31` gets a valid literal rather than a 400.
 */
import {
  GROUP_COUNT_ALIAS,
  type AggregateMethod,
  type EntitySetModel,
  type EntityTypeModel,
  type FilterCondition,
  type Grouping,
  type PropertyModel,
  type PropertyPath,
  type QueryState,
  type QueryTarget,
  type ServiceModel,
} from './types'

/** A value that does not fit the type of its property. */
export class QueryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QueryError'
  }
}

const INTEGER = new Set(['Edm.Byte', 'Edm.SByte', 'Edm.Int16', 'Edm.Int32', 'Edm.Int64'])
const DECIMAL = new Set(['Edm.Decimal', 'Edm.Double', 'Edm.Single'])

export function emptyQuery(entitySet: string): QueryState {
  return {
    entitySet,
    steps: [],
    select: [],
    filters: [],
    join: 'and',
    rawFilter: '',
    orderBy: [],
    expand: [],
    group: null,
    top: 50,
    skip: 0,
    count: true,
  }
}

/** A query from an older link, or one a host wrote by hand, made whole. */
export function completeQuery(partial: Partial<QueryState> & { entitySet: string }): QueryState {
  return { ...emptyQuery(partial.entitySet), ...partial }
}

export function normalizeServiceRoot(url: string): string {
  let root = url.trim()
  // Query and fragment belong to a request, not to the service.
  root = root.replace(/[?#].*$/, '')
  root = root.replace(/\/\$metadata$/i, '')
  return root.replace(/\/+$/, '')
}

export function resolveTarget(model: ServiceModel, state: QueryState): QueryTarget {
  const set = model.entitySets.find((s) => s.name === state.entitySet)
  if (!set) throw new QueryError(`Unbekanntes Entity-Set „${state.entitySet}“`)
  let type = set.entityType
  let collection = true
  let path = set.name
  for (const step of state.steps) {
    if (collection && step.key === null) throw new QueryError(`Vor „${step.navigation}“ fehlt der Schlüssel`)
    if (!collection && step.key !== null) throw new QueryError(`„${path}“ ist ein einzelner Eintrag, ohne Schlüssel`)
    const nav = type.navigationProperties.find((n) => n.name === step.navigation)
    if (!nav) throw new QueryError(`„${step.navigation}“ ist keine Verknüpfung von ${type.name}`)
    const next = model.entityTypes.get(nav.target)
    if (!next) throw new QueryError(`Der Zieltyp ${nav.target} fehlt in $metadata`)
    path += `${step.key !== null ? `(${step.key})` : ''}/${nav.name}`
    type = next
    collection = nav.collection
  }
  return { type, collection, path }
}

/** `1`, `'ALFKI'`, `OrderID=10248,ProductID=11` — from the row's key values, as literals of their types. */
export function keyPredicate(type: EntityTypeModel, row: Record<string, unknown>): string | null {
  if (type.key.length === 0) return null
  const parts: string[] = []
  for (const name of type.key) {
    const p = type.properties.find((x) => x.name === name)
    const value = row[name]
    if (!p || value === null || value === undefined || typeof value === 'object') return null
    parts.push(literal(p, String(value)))
  }
  return type.key.length === 1 ? parts[0] : type.key.map((k, i) => `${k}=${parts[i]}`).join(',')
}

export function buildUrl(serviceRoot: string, model: ServiceModel, state: QueryState): string {
  const target = resolveTarget(model, state)
  // Filter, sort and paths work on the target type; a pseudo set carries it.
  const set: EntitySetModel = { name: target.path, entityType: target.type }

  const options: [string, string][] = []
  const group = state.group
  const base = `${normalizeServiceRoot(serviceRoot)}/${encodePath(target.path)}`

  // A single entity takes $select and $expand, nothing that ranges over rows.
  if (!target.collection) {
    const select = withKeys(state.select, target.type)
    if (select.length > 0) options.push(['$select', select.join(',')])
    const expand = expandOption(model, target.type, state)
    if (expand) options.push(['$expand', expand])
    return withQuery(base, options)
  }

  const filter = filterExpression(model, set, state)

  if (group) {
    /*
     * Aggregated rows have no $select or $expand. The filter goes into the
     * pipeline before the grouping: as $filter it would be applied to the
     * aggregated result, where the properties it names are gone.
     */
    options.push(['$apply', applyOption(model, set.entityType, group, filter)])
  } else {
    const select = withKeys(state.select, target.type)
    if (select.length > 0) options.push(['$select', select.join(',')])
    if (filter) options.push(['$filter', filter])
  }

  if (state.orderBy.length > 0) {
    // After a grouping only the grouped paths and the aliases are left to sort by.
    const aliases = new Set(group ? groupAliases(group) : [])
    const order = state.orderBy.map((o) => {
      if (group && !aliases.has(o.property) && !group.by.includes(o.property)) {
        throw new QueryError(`Nach „${o.property}“ lässt sich nicht sortieren — es ist weder gruppiert noch berechnet`)
      }
      const name = aliases.has(o.property) ? o.property : resolvePath(model, set.entityType, o.property).name
      return o.descending ? `${name} desc` : name
    })
    options.push(['$orderby', order.join(',')])
  }

  if (!group) {
    const expand = expandOption(model, set.entityType, state)
    if (expand) options.push(['$expand', expand])
  }
  if (state.top !== null) {
    if (!Number.isInteger(state.top) || state.top < 0) throw new QueryError('$top muss eine ganze Zahl ≥ 0 sein')
    options.push(['$top', String(state.top)])
  }
  if (state.skip > 0) {
    if (!Number.isInteger(state.skip)) throw new QueryError('$skip muss eine ganze Zahl ≥ 0 sein')
    options.push(['$skip', String(state.skip)])
  }
  if (state.count) options.push(['$count', 'true'])

  return withQuery(base, options)
}

function withQuery(base: string, options: [string, string][]): string {
  const query = options.map(([k, v]) => `${k}=${encodeOption(v)}`).join('&')
  return query ? `${base}?${query}` : base
}

/**
 * A `$select` keeps the key: without it a row could not be followed to what
 * it links to. Only added when something is selected at all.
 */
function withKeys(select: string[], type: EntityTypeModel): string[] {
  if (select.length === 0) return select
  return [...type.key.filter((k) => !select.includes(k)), ...select]
}

/** The resource path, `Customers('O''Brien')/Orders` — names and literals encoded, structure kept. */
function encodePath(path: string): string {
  return encodeURIComponent(path)
    .replace(/%2F/g, '/')
    .replace(/%28/g, '(')
    .replace(/%29/g, ')')
    .replace(/%2C/g, ',')
    .replace(/%3D/g, '=')
}

/**
 * Percent-encodes what has to be, and leaves the characters OData
 * expressions are made of readable — the URL is meant to be copied and read.
 */
function encodeOption(value: string): string {
  // `=` and `$` are safe inside a value — servers split a parameter at its
  // first `=` — and keep `$expand=Nav($select=a)` readable.
  return encodeURIComponent(value)
    .replace(/%2C/g, ',')
    .replace(/%2F/g, '/')
    .replace(/%3A/g, ':')
    .replace(/%40/g, '@')
    .replace(/%24/g, '$')
    .replace(/%3D/g, '=')
}

export function filterExpression(model: ServiceModel, set: EntitySetModel, state: QueryState): string {
  const conditions = state.filters
    .filter((f) => f.property)
    .map((f) => condition(resolvePath(model, set.entityType, f.property), f))
  const built =
    conditions.length === 0 ? '' : conditions.length === 1 ? conditions[0] : conditions.join(` ${state.join} `)
  const raw = state.rawFilter.trim()
  if (built && raw) return `(${built}) and (${raw})`
  return built || raw
}

/**
 * The property a path names, as a model whose `name` is the whole path — so
 * conditions and messages carry `Category/Name`, not just `Name`.
 *
 * Every step but the last has to be a to-one navigation property: a to-many
 * one has no single value to compare, that takes `any`/`all`, which the raw
 * filter field is for.
 */
export function resolvePath(model: ServiceModel, type: EntityTypeModel, path: string): PropertyModel {
  const steps = path.split('/')
  let current = type
  for (const step of steps.slice(0, -1)) {
    const nav = current.navigationProperties.find((n) => n.name === step)
    if (!nav) throw new QueryError(`„${step}“ ist keine Verknüpfung von ${current.name}`)
    if (nav.collection) {
      throw new QueryError(`„${step}“ verweist auf mehrere Einträge — dafür any/all im eigenen Ausdruck`)
    }
    const next = model.entityTypes.get(nav.target)
    if (!next) throw new QueryError(`Der Zieltyp ${nav.target} von „${step}“ fehlt in $metadata`)
    current = next
  }
  const last = steps[steps.length - 1]
  const p = current.properties.find((x) => x.name === last)
  if (!p) throw new QueryError(`„${path}“ ist keine Eigenschaft von ${type.name}`)
  if (p.structured) throw new QueryError(`„${path}“ ist strukturiert und lässt sich so nicht vergleichen`)
  return { ...p, name: path }
}

export function propertyPaths(model: ServiceModel, type: EntityTypeModel, depth = 2): PropertyPath[] {
  const out: PropertyPath[] = []
  const walk = (t: EntityTypeModel, via: string[], seen: Set<string>) => {
    for (const p of t.properties) {
      if (!p.structured) out.push({ path: [...via, p.name].join('/'), via, property: p })
    }
    if (via.length >= depth) return
    for (const nav of t.navigationProperties) {
      const target = model.entityTypes.get(nav.target)
      // To-many steps cannot be compared through; a type already on the way would loop.
      if (nav.collection || !target || seen.has(target.name)) continue
      walk(target, [...via, nav.name], new Set(seen).add(target.name))
    }
  }
  walk(type, [], new Set([type.name]))
  return out
}

const NUMERIC = new Set(['Edm.Byte', 'Edm.SByte', 'Edm.Int16', 'Edm.Int32', 'Edm.Int64', 'Edm.Decimal', 'Edm.Double', 'Edm.Single'])

/** Which methods a property can be aggregated with: sums and means need numbers. */
export function aggregateMethods(p: PropertyModel): AggregateMethod[] {
  if (NUMERIC.has(p.type)) return ['sum', 'average', 'min', 'max', 'countdistinct']
  if (p.type === 'Edm.Boolean' || p.enumMembers) return ['countdistinct']
  return ['min', 'max', 'countdistinct']
}

/** The result columns a grouping adds, in order. */
export function groupAliases(group: Grouping): string[] {
  return [...group.aggregates.map((a) => a.alias), ...(group.count ? [GROUP_COUNT_ALIAS] : [])]
}

const ALIAS = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * `filter(…)/groupby((a,b/c),aggregate(x with sum as Total,$count as Anzahl))`.
 * Without `by` only the aggregate; without aggregates a distinct grouping.
 */
function applyOption(model: ServiceModel, type: EntityTypeModel, group: Grouping, filter: string): string {
  const aliases = groupAliases(group)
  if (group.by.length === 0 && aliases.length === 0) {
    throw new QueryError('Eine Gruppierung braucht mindestens eine Spalte oder ein Aggregat')
  }
  const seen = new Set<string>()
  for (const alias of aliases) {
    if (!ALIAS.test(alias)) throw new QueryError(`„${alias}“ taugt nicht als Spaltenname (Buchstaben, Ziffern, _)`)
    if (seen.has(alias)) throw new QueryError(`Der Spaltenname „${alias}“ kommt doppelt vor`)
    seen.add(alias)
  }

  const parts = group.aggregates.map((a) => {
    const p = resolvePath(model, type, a.property)
    if (!aggregateMethods(p).includes(a.method)) {
      throw new QueryError(`${a.method} geht nicht auf „${a.property}“ (${p.type})`)
    }
    return `${p.name} with ${a.method} as ${a.alias}`
  })
  if (group.count) parts.push(`$count as ${GROUP_COUNT_ALIAS}`)
  const aggregate = parts.length > 0 ? `aggregate(${parts.join(',')})` : ''

  const by = group.by.map((path) => resolvePath(model, type, path).name)
  const step = by.length > 0 ? `groupby((${by.join(',')})${aggregate ? `,${aggregate}` : ''})` : aggregate
  return filter ? `filter(${filter})/${step}` : step
}

/** `Category($select=Name,Description),Orders` — one level, each with its own `$select`. */
function expandOption(model: ServiceModel, type: EntityTypeModel, state: QueryState): string {
  return state.expand
    .map((e) => {
      const nav = type.navigationProperties.find((n) => n.name === e.navigation)
      if (!nav) throw new QueryError(`„${e.navigation}“ ist keine Verknüpfung von ${type.name}`)
      if (e.select.length === 0) return nav.name
      const target = model.entityTypes.get(nav.target)
      const unknown = e.select.filter((s) => !target?.properties.some((p) => p.name === s))
      if (unknown.length > 0) throw new QueryError(`${nav.target} hat keine Eigenschaft ${unknown.join(', ')}`)
      return `${nav.name}($select=${e.select.join(',')})`
    })
    .join(',')
}

function condition(p: PropertyModel, f: FilterCondition): string {
  switch (f.operator) {
    case 'null':
      return `${p.name} eq null`
    case 'notnull':
      return `${p.name} ne null`
    case 'contains':
    case 'startswith':
    case 'endswith':
      if (p.type !== 'Edm.String') throw new QueryError(`${f.operator} geht nur auf Text, „${p.name}“ ist ${p.type}`)
      return `${f.operator}(${p.name},${literal(p, f.value)})`
    default:
      return `${p.name} ${f.operator} ${literal(p, f.value)}`
  }
}

/** The OData literal for `value` as a value of `p`. */
export function literal(p: PropertyModel, value: string): string {
  const v = value.trim()
  const fail = (what: string): never => {
    throw new QueryError(`„${value}“ ist ${what} — ${p.name} ist ${p.type}`)
  }

  if (p.enumMembers) {
    if (!p.enumMembers.includes(v)) fail(`kein Wert von ${p.type}`)
    return `${p.type}'${v}'`
  }
  if (p.type === 'Edm.String') return `'${value.replace(/'/g, "''")}'`
  if (INTEGER.has(p.type)) return /^[+-]?\d+$/.test(v) ? v : fail('keine ganze Zahl')
  if (DECIMAL.has(p.type)) {
    return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v) || /^(NaN|-?INF)$/.test(v) ? v : fail('keine Zahl')
  }
  switch (p.type) {
    case 'Edm.Boolean':
      return v === 'true' || v === 'false' ? v : fail('weder true noch false')
    case 'Edm.Date':
      return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fail('kein Datum (JJJJ-MM-TT)')
    case 'Edm.DateTimeOffset':
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return `${v}T00:00:00Z`
      // A datetime-local field has no zone: it shows the browser's local time, so that is what it means.
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v)) {
        const local = new Date(v)
        return Number.isNaN(local.getTime()) ? fail('kein Zeitpunkt') : local.toISOString().replace('.000Z', 'Z')
      }
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v)
        ? v
        : fail('kein Zeitpunkt (JJJJ-MM-TTThh:mm:ssZ)')
    case 'Edm.TimeOfDay':
      return /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? v : fail('keine Uhrzeit (hh:mm:ss)')
    case 'Edm.Duration':
      // The prefixed form is understood by 4.0 and 4.01 servers alike.
      return /^-?P/.test(v) ? `duration'${v}'` : fail('keine Dauer (ISO 8601, z. B. PT1H)')
    case 'Edm.Guid':
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : fail('keine GUID')
    default:
      // Binary, geo and others: taken as typed, the server judges.
      return v
  }
}
