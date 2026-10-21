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

/** A navigation property: a link to another entity type. */
export interface NavigationModel {
  readonly name: string
  /** Qualified entity type at the other end — look it up in `ServiceModel.entityTypes` */
  readonly target: string
  /** To-many: cannot be stepped through in a path, only expanded or used with any/all */
  readonly collection: boolean
}

export interface EntityTypeModel {
  /** Qualified with the schema namespace */
  readonly name: string
  readonly key: readonly string[]
  readonly properties: readonly PropertyModel[]
  readonly navigationProperties: readonly NavigationModel[]
}

export interface EntitySetModel {
  readonly name: string
  readonly entityType: EntityTypeModel
}

export interface ServiceModel {
  /** `4.0`, `4.01` — from the metadata document */
  readonly version: string
  readonly entitySets: readonly EntitySetModel[]
  /** Every entity type by qualified name — the targets of navigation properties */
  readonly entityTypes: ReadonlyMap<string, EntityTypeModel>
  /**
   * Whether `$metadata` announces `$apply` (`Aggregation.ApplySupported`).
   * `null`: it says nothing — many servers that can aggregate don't announce
   * it, so the client probes (`ODataClient.probeApply`).
   */
  readonly applySupported: boolean | null
}

/**
 * A property reachable from an entity type, directly or through to-one
 * navigation properties: `Name`, `Category/Name`, `Supplier/Address/City`.
 */
export interface PropertyPath {
  /** As it goes into `$filter` and `$orderby` */
  readonly path: string
  /** The navigation steps before the property, empty for a direct one */
  readonly via: readonly string[]
  readonly property: PropertyModel
}

/* -------------------------------------------------------------------- query */

export type CompareOperator = 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le'
export type FunctionOperator = 'contains' | 'startswith' | 'endswith'
export type NullOperator = 'null' | 'notnull'
export type FilterOperator = CompareOperator | FunctionOperator | NullOperator

export interface FilterCondition {
  /** A property or a path through to-one navigation, `Category/Name` */
  property: string
  operator: FilterOperator
  /** As typed by the user; encoded per the property's Edm type */
  value: string
}

export interface OrderBy {
  property: string
  descending: boolean
}

export type AggregateMethod = 'sum' | 'average' | 'min' | 'max' | 'countdistinct'

/** `price with sum as Total` */
export interface Aggregate {
  /** A property path, as in `$filter` */
  property: string
  method: AggregateMethod
  /** The name of the result column */
  alias: string
}

/**
 * `$apply=groupby((by…),aggregate(…))`. Without `by` the whole set is one
 * group; without aggregates a grouping is a distinct list of its values.
 */
export interface Grouping {
  by: string[]
  aggregates: Aggregate[]
  /** `$count as <countAlias>` — the number of rows per group */
  count: boolean
}

/** The alias of the per-group row count */
export const GROUP_COUNT_ALIAS = 'Anzahl'

/**
 * One step from a result row to what it links to: the row's key (if the step
 * starts from a collection), then the navigation property.
 * `Customers('ALFKI')/Orders` is `[{ key: "'ALFKI'", navigation: 'Orders' }]`.
 */
export interface NavigationStep {
  /** The key predicate without parentheses, `1`, `'ALFKI'`, `OrderID=1,ProductID=2`; `null` after a to-one step */
  key: string | null
  navigation: string
}

/** Where the steps of a query lead. */
export interface QueryTarget {
  readonly type: EntityTypeModel
  /** `false`: a single entity — no filter, sort or paging there */
  readonly collection: boolean
  /** `Customers('ALFKI')/Orders` — for headings and breadcrumbs */
  readonly path: string
}

/** One `$expand` item, with its own `$select` (empty: all properties). */
export interface ExpandItem {
  navigation: string
  select: string[]
}

/**
 * Everything a query consists of. Plain data, so a host can keep it in its
 * own URL, store or history.
 */
export interface QueryState {
  entitySet: string
  /** From the set through links to related entities; empty: the set itself */
  steps: NavigationStep[]
  select: string[]
  filters: FilterCondition[]
  /** How the conditions are joined */
  join: 'and' | 'or'
  /** A hand-written `$filter` expression, and-ed with the conditions */
  rawFilter: string
  orderBy: OrderBy[]
  /** Related entities to load along, `$expand` */
  expand: ExpandItem[]
  /** Aggregation via `$apply`; `null`: rows as they are */
  group: Grouping | null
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
  /** Fills in what an older or hand-made query lacks */
  completeQuery(partial: Partial<QueryState> & { entitySet: string }): QueryState
  /**
   * The comparable properties of a type and of the types behind its to-one
   * navigation properties, up to `depth` steps — what `$filter` and
   * `$orderby` can name. Cycles are not followed.
   */
  propertyPaths(model: ServiceModel, type: EntityTypeModel, depth?: number): PropertyPath[]
  /**
   * Whether the entity set answers `$apply`, found out by asking it for its
   * row count that way. For services whose `$metadata` says nothing.
   */
  probeApply(serviceRoot: string, entitySet: string): Promise<boolean>
  /** A metadata document in hand — a file, where the service blocks the browser */
  parseMetadata(document: string): ServiceModel
  /** The type the query's steps lead to, and whether it is a collection */
  resolveTarget(model: ServiceModel, state: QueryState): QueryTarget
  /** The key predicate of a result row, or `null` if the row lacks a key property */
  keyPredicate(type: EntityTypeModel, row: Record<string, unknown>): string | null
  /** The aggregation methods a property allows — sums and means only on numbers */
  aggregateMethods(property: PropertyModel): AggregateMethod[]
  /** The result columns a grouping adds: aggregate aliases, then the count */
  groupAliases(group: Grouping): string[]
}

export const ODATA_CLIENT = 'odata.client'
