/**
 * The HTTP side: `$metadata` and query requests, straight from the browser.
 *
 * There is no proxy. A service has to allow the page's origin via CORS —
 * Fennec OData does with `odata.cors.origin`. A refused request surfaces as
 * status 0, and the message says what that usually means.
 */
import { parseMetadata } from './metadata'
import {
  aggregateMethods,
  buildUrl,
  completeQuery,
  emptyQuery,
  groupAliases,
  keyPredicate,
  normalizeServiceRoot,
  propertyPaths,
  resolveTarget,
} from './query'
import type { ODataClient, ODataFailure, QueryResult, ServiceModel } from './types'

export class ODataRequestError extends Error implements ODataFailure {
  constructor(
    readonly status: number,
    message: string,
    readonly url: string,
  ) {
    super(message)
    this.name = 'ODataRequestError'
  }
}

/**
 * Only `Accept` goes out. Any other header — `OData-MaxVersion` included —
 * makes the request preflighted, and many services refuse the preflight
 * (services.odata.org answers OPTIONS with 501). Without it a service answers
 * in its highest version, which is what we want anyway.
 */
async function get(url: string, accept: string): Promise<Response> {
  let res: Response
  try {
    res = await fetch(url, { headers: { Accept: accept } })
  } catch {
    throw new ODataRequestError(
      0,
      'Keine Antwort — der Dienst ist nicht erreichbar oder erlaubt diesen Ursprung nicht (CORS).',
      url,
    )
  }
  if (!res.ok) throw new ODataRequestError(res.status, await errorMessage(res), url)
  return res
}

/** The OData error body if there is one, else the status line. */
async function errorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown; code?: unknown } }
    const message = body.error?.message
    // 4.0 JSON had { message: { value } } in some implementations.
    const value = typeof message === 'object' && message !== null ? (message as { value?: unknown }).value : message
    if (typeof value === 'string' && value) return value
  } catch {
    /* not JSON */
  }
  const xmlMessage = /<(?:\w+:)?message[^>]*>([^<]+)</i.exec(text)?.[1]
  return xmlMessage?.trim() || `HTTP ${res.status} ${res.statusText}`.trim()
}

async function loadMetadata(serviceRoot: string): Promise<ServiceModel> {
  const url = `${normalizeServiceRoot(serviceRoot)}/$metadata`
  const res = await get(url, 'application/json, application/xml;q=0.9, */*;q=0.1')
  try {
    return parseMetadata(await res.text())
  } catch (err) {
    throw new ODataRequestError(res.status, `$metadata nicht lesbar: ${(err as Error).message}`, url)
  }
}

async function execute(url: string): Promise<QueryResult> {
  const res = await get(url, 'application/json;odata.metadata=minimal, application/json;q=0.9')
  let body: Record<string, unknown>
  try {
    body = (await res.json()) as Record<string, unknown>
  } catch {
    throw new ODataRequestError(res.status, 'Die Antwort ist kein JSON.', url)
  }
  // 4.01 allows the annotations without the `odata.` prefix.
  const count = body['@odata.count'] ?? body['@count']
  const next = body['@odata.nextLink'] ?? body['@nextLink']
  const rows = Array.isArray(body.value) ? (body.value as Record<string, unknown>[]) : [body]
  return {
    url,
    rows,
    count: typeof count === 'number' ? count : typeof count === 'string' ? Number(count) : null,
    // A relative next link is relative to the request URL.
    nextLink: typeof next === 'string' ? new URL(next, url).toString() : null,
  }
}

/**
 * Asks the set for its row count via `$apply`. A server without aggregation
 * answers 400 or 501; one with it, a single row. Anything else — no answer at
 * all — counts as no.
 */
async function probeApply(serviceRoot: string, entitySet: string): Promise<boolean> {
  const url = `${normalizeServiceRoot(serviceRoot)}/${encodeURIComponent(entitySet)}?$apply=aggregate($count as n)`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return false
    const body = (await res.json()) as { value?: unknown }
    return Array.isArray(body.value)
  } catch {
    return false
  }
}

export const client: ODataClient = {
  normalizeServiceRoot,
  loadMetadata,
  buildUrl,
  execute,
  emptyQuery,
  completeQuery,
  propertyPaths,
  probeApply,
  aggregateMethods,
  groupAliases,
  parseMetadata,
  resolveTarget,
  keyPredicate,
}
