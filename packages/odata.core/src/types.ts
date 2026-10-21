/**
 * The contract of the odata.core bundle.
 *
 * Other bundles import from this file with `import type` only — types vanish
 * at runtime, so no code of this bundle is copied into theirs. What they need
 * at runtime they get from the `odata.client` service.
 */

/* ----------------------------------------------------------------- metadata */

/** A structural property of an entity type, base types already folded in. */
export interface PropertyModel {
  readonly name: string
  /** Qualified type, `Edm.String`, `Ns.Color`, `Collection(Edm.Int32)` */
  readonly type: string
  readonly nullable: boolean
  /** Set when `type` names an enum type of the service */
  readonly enumMembers?: readonly string[]
  /** Collection-valued or complex: cannot be compared in `$filter` directly */
  readonly structured: boolean
}

export interface EntityTypeModel {
  /** Qualified with the schema namespace */
  readonly name: string
  readonly key: readonly string[]
  readonly properties: readonly PropertyModel[]
  readonly navigationProperties: readonly string[]
}

export interface EntitySetModel {
  readonly name: string
  readonly entityType: EntityTypeModel
}

export interface ServiceModel {
  /** `4.0`, `4.01` — from the metadata document */
  readonly version: string
  readonly entitySets: readonly EntitySetModel[]
}

/* -------------------------------------------------------------------- query */

export type CompareOperator = 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le'
export type FunctionOperator = 'contains' | 'startswith' | 'endswith'
export type NullOperator = 'null' | 'notnull'
export type FilterOperator = CompareOperator | FunctionOperator | NullOperator

export interface FilterCondition {
  property: string
  operator: FilterOperator
  /** As typed by the user; encoded per the property's Edm type */
  value: string
}

export interface OrderBy {
  property: string
  descending: boolean
}

/**
 * Everything a query consists of. Plain data, so a host can keep it in its
 * own URL, store or history.
 */
export interface QueryState {
  entitySet: string
  select: string[]
  filters: FilterCondition[]
  /** How the conditions are joined */
  join: 'and' | 'or'
  /** A hand-written `$filter` expression, and-ed with the conditions */
  rawFilter: string
  orderBy: OrderBy[]
  /** `null` leaves paging to the server */
  top: number | null
  skip: number
  count: boolean
}

/* ------------------------------------------------------------------ results */

export interface QueryResult {
  /** The URL that produced this page */
  readonly url: string
  readonly rows: readonly Record<string, unknown>[]
  /** `@odata.count`, if `$count=true` was asked and the server answered */
  readonly count: number | null
  /** Server-driven paging: the next page, if the server cut this one */
  readonly nextLink: string | null
}

/** A failed request, with what the server said about it. */
export interface ODataFailure {
  /** 0: no response at all — network, CORS or mixed content */
  readonly status: number
  readonly message: string
  readonly url: string
}

/* ------------------------------------------------------------------ service */

/** Registered by odata.core as `odata.client`. */
export interface ODataClient {
  /** `…/$metadata`, a trailing slash or a set path cut back to the service root */
  normalizeServiceRoot(url: string): string
  /** Reads `$metadata`, CSDL JSON if the server offers it, else CSDL XML */
  loadMetadata(serviceRoot: string): Promise<ServiceModel>
  /** The query URL — throws `QueryError` for a value that does not fit its type */
  buildUrl(serviceRoot: string, model: ServiceModel, state: QueryState): string
  execute(url: string): Promise<QueryResult>
  emptyQuery(entitySet: string): QueryState
}

export const ODATA_CLIENT = 'odata.client'
