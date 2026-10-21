/**
 * odata.core — reading and querying OData services, without any UI.
 *
 * Registers the client as the `odata.client` service. The functions are
 * exported as well, for a host that wants them without going through the
 * service registry.
 */
import type { ModuleContext } from '@eclipse-daanse/tsm'
import { client } from './client'
import { ODATA_CLIENT } from './types'

export { client, ODataRequestError } from './client'
export { parseMetadata } from './metadata'
export {
  aggregateMethods,
  buildUrl,
  completeQuery,
  emptyQuery,
  filterExpression,
  groupAliases,
  keyPredicate,
  literal,
  normalizeServiceRoot,
  propertyPaths,
  QueryError,
  resolvePath,
  resolveTarget,
} from './query'
export * from './types'

export function activate(context: ModuleContext): void {
  context.services.register(ODATA_CLIENT, client)
}

export function deactivate(context: ModuleContext): void {
  context.services.unregister(ODATA_CLIENT)
}
