/**
 * Turns a `QueryState` into an OData URL.
 *
 * Read-only by construction: only system query options of a GET are built.
 * Values are encoded per the Edm type of their property, so a user typing
 * `O'Brien` or `2024-01-31` gets a valid literal rather than a 400.
 */
import type { EntitySetModel, FilterCondition, PropertyModel, QueryState, ServiceModel } from './types'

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
  return { entitySet, select: [], filters: [], join: 'and', rawFilter: '', orderBy: [], top: 50, skip: 0, count: true }
}

export function normalizeServiceRoot(url: string): string {
  let root = url.trim()
  // Query and fragment belong to a request, not to the service.
  root = root.replace(/[?#].*$/, '')
  root = root.replace(/\/\$metadata$/i, '')
  return root.replace(/\/+$/, '')
}

export function buildUrl(serviceRoot: string, model: ServiceModel, state: QueryState): string {
  const set = model.entitySets.find((s) => s.name === state.entitySet)
  if (!set) throw new QueryError(`Unbekanntes Entity-Set „${state.entitySet}“`)

  const options: [string, string][] = []
  if (state.select.length > 0) options.push(['$select', state.select.join(',')])

  const filter = filterExpression(set, state)
  if (filter) options.push(['$filter', filter])

  if (state.orderBy.length > 0) {
    options.push(['$orderby', state.orderBy.map((o) => (o.descending ? `${o.property} desc` : o.property)).join(',')])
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

  const query = options.map(([k, v]) => `${k}=${encodeOption(v)}`).join('&')
  return `${normalizeServiceRoot(serviceRoot)}/${encodeURIComponent(set.name)}${query ? `?${query}` : ''}`
}

/**
 * Percent-encodes what has to be, and leaves the characters OData
 * expressions are made of readable — the URL is meant to be copied and read.
 */
function encodeOption(value: string): string {
  return encodeURIComponent(value).replace(/%2C/g, ',').replace(/%2F/g, '/').replace(/%3A/g, ':').replace(/%40/g, '@')
}

export function filterExpression(set: EntitySetModel, state: QueryState): string {
  const conditions = state.filters
    .filter((f) => f.property)
    .map((f) => condition(property(set, f.property), f))
  const built =
    conditions.length === 0 ? '' : conditions.length === 1 ? conditions[0] : conditions.join(` ${state.join} `)
  const raw = state.rawFilter.trim()
  if (built && raw) return `(${built}) and (${raw})`
  return built || raw
}

function property(set: EntitySetModel, name: string): PropertyModel {
  const p = set.entityType.properties.find((x) => x.name === name)
  if (!p) throw new QueryError(`„${name}“ ist keine Eigenschaft von ${set.name}`)
  if (p.structured) throw new QueryError(`„${name}“ ist strukturiert und lässt sich so nicht filtern`)
  return p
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
