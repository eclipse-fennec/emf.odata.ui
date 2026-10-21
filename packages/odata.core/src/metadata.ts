/**
 * Reads a service's `$metadata` into a flat model: entity sets with their
 * entity type, key and properties, base types folded in.
 *
 * Both CSDL representations are understood. JSON is asked for first, but
 * plenty of servers (Northwind, TripPin, SAP) only speak XML and answer with
 * it regardless — the body decides, not the request.
 */
import type { EntitySetModel, EntityTypeModel, NavigationModel, PropertyModel, ServiceModel } from './types'

/** What both representations are read into before the sets are resolved. */
interface RawType {
  name: string
  baseType?: string
  key: string[]
  properties: { name: string; type: string; nullable: boolean }[]
  /** `type` may be `Collection(…)` */
  navigation: { name: string; type: string }[]
}

interface RawSchema {
  entityTypes: Map<string, RawType>
  complexTypes: Set<string>
  enumTypes: Map<string, string[]>
  /** Alias → namespace */
  aliases: Map<string, string>
  entitySets: { name: string; type: string }[]
  version: string
  /** Aggregation.ApplySupported found anywhere; `null`: not announced */
  applySupported: boolean | null
}

const AGGREGATION = 'Org.OData.Aggregation.V1'

/** The term, under its namespace and under every alias the document gives it. */
function applyTerms(aliases: Iterable<string>): Set<string> {
  return new Set([AGGREGATION, ...aliases].map((prefix) => `${prefix}.ApplySupported`))
}

export function parseMetadata(body: string): ServiceModel {
  const trimmed = body.trimStart()
  const raw = trimmed.startsWith('{') ? readJson(JSON.parse(trimmed)) : readXml(trimmed)
  return resolve(raw)
}

/* --------------------------------------------------------------------- XML */

function readXml(xml: string): RawSchema {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('$metadata is neither CSDL JSON nor well-formed CSDL XML')
  }
  const raw = emptySchema(doc.documentElement.getAttribute('Version') ?? '4.0')

  // The term may be used under an alias the edmx:Reference gives the vocabulary.
  const aggregationAliases = byLocalName(doc, 'Include')
    .filter((i) => i.getAttribute('Namespace') === AGGREGATION && i.getAttribute('Alias'))
    .map((i) => i.getAttribute('Alias')!)
  const terms = applyTerms(aggregationAliases)
  if (byLocalName(doc, 'Annotation').some((a) => terms.has(a.getAttribute('Term') ?? ''))) {
    raw.applySupported = true
  }

  // Namespaces differ between 4.0 and 4.01 and between vendors; the local
  // names are what CSDL defines.
  for (const schema of byLocalName(doc, 'Schema')) {
    const ns = schema.getAttribute('Namespace') ?? ''
    const alias = schema.getAttribute('Alias')
    if (alias) raw.aliases.set(alias, ns)

    for (const el of children(schema, 'EntityType')) {
      const name = `${ns}.${el.getAttribute('Name')}`
      raw.entityTypes.set(name, {
        name,
        baseType: el.getAttribute('BaseType') ?? undefined,
        key: children(el, 'Key').flatMap((k) => children(k, 'PropertyRef')).map((r) => r.getAttribute('Name') ?? ''),
        properties: children(el, 'Property').map((p) => ({
          name: p.getAttribute('Name') ?? '',
          type: p.getAttribute('Type') ?? 'Edm.String',
          nullable: p.getAttribute('Nullable') !== 'false',
        })),
        navigation: children(el, 'NavigationProperty').map((n) => ({
          name: n.getAttribute('Name') ?? '',
          type: n.getAttribute('Type') ?? '',
        })),
      })
    }
    for (const el of children(schema, 'ComplexType')) raw.complexTypes.add(`${ns}.${el.getAttribute('Name')}`)
    for (const el of children(schema, 'EnumType')) {
      raw.enumTypes.set(
        `${ns}.${el.getAttribute('Name')}`,
        children(el, 'Member').map((m) => m.getAttribute('Name') ?? ''),
      )
    }
    for (const container of children(schema, 'EntityContainer')) {
      for (const set of children(container, 'EntitySet')) {
        raw.entitySets.push({ name: set.getAttribute('Name') ?? '', type: set.getAttribute('EntityType') ?? '' })
      }
    }
  }
  return raw
}

function byLocalName(doc: Document, name: string): Element[] {
  return Array.from(doc.getElementsByTagNameNS('*', name))
}

function children(parent: Element, name: string): Element[] {
  return Array.from(parent.children).filter((c) => c.localName === name)
}

/* -------------------------------------------------------------------- JSON */

type JsonObject = Record<string, unknown>

function readJson(doc: JsonObject): RawSchema {
  const raw = emptySchema(String(doc.$Version ?? '4.01'))
  const containerName = typeof doc.$EntityContainer === 'string' ? doc.$EntityContainer : ''

  const aggregationAliases: string[] = []
  if (isObject(doc.$Reference)) {
    for (const ref of Object.values(doc.$Reference)) {
      const includes = isObject(ref) && Array.isArray(ref.$Include) ? ref.$Include : []
      for (const inc of includes) {
        if (isObject(inc) && inc.$Namespace === AGGREGATION && typeof inc.$Alias === 'string') {
          aggregationAliases.push(inc.$Alias)
        }
      }
    }
  }
  const terms = [...applyTerms(aggregationAliases)].map((t) => `@${t}`)
  if (hasAnnotation(doc, terms)) raw.applySupported = true

  for (const [ns, value] of Object.entries(doc)) {
    if (ns.startsWith('$') || !isObject(value)) continue
    if (typeof value.$Alias === 'string') raw.aliases.set(value.$Alias, ns)

    for (const [name, element] of Object.entries(value)) {
      if (name.startsWith('$') || !isObject(element)) continue
      const qualified = `${ns}.${name}`
      switch (element.$Kind) {
        case 'EntityType': {
          const members = Object.entries(element).filter(([k, v]) => !k.startsWith('$') && isObject(v)) as [
            string,
            JsonObject,
          ][]
          raw.entityTypes.set(qualified, {
            name: qualified,
            baseType: typeof element.$BaseType === 'string' ? element.$BaseType : undefined,
            // A key part is a name or `{ alias: path }`; only plain names matter here.
            key: Array.isArray(element.$Key) ? element.$Key.filter((k): k is string => typeof k === 'string') : [],
            properties: members
              .filter(([, m]) => m.$Kind === undefined || m.$Kind === 'Property')
              .map(([n, m]) => ({
                name: n,
                type: jsonType(m),
                // Unlike XML, an absent $Nullable means false in CSDL JSON.
                nullable: m.$Nullable === true,
              })),
            navigation: members
              .filter(([, m]) => m.$Kind === 'NavigationProperty')
              .map(([n, m]) => ({ name: n, type: jsonType(m) })),
          })
          break
        }
        case 'ComplexType':
          raw.complexTypes.add(qualified)
          break
        case 'EnumType':
          raw.enumTypes.set(
            qualified,
            Object.keys(element).filter((k) => !k.startsWith('$') && !k.includes('@')),
          )
          break
        case 'EntityContainer':
          if (containerName && qualified !== containerName) break
          for (const [setName, set] of Object.entries(element)) {
            if (setName.startsWith('$') || !isObject(set) || set.$Collection !== true) continue
            raw.entitySets.push({ name: setName, type: String(set.$Type ?? '') })
          }
          break
      }
    }
  }
  return raw
}

/** JSON CSDL omits `$Type` for strings and marks collections separately. */
function jsonType(member: JsonObject): string {
  const type = typeof member.$Type === 'string' ? member.$Type : 'Edm.String'
  return member.$Collection === true ? `Collection(${type})` : type
}

/** An annotation key (`@Term`, also `@Term#Qualifier`) anywhere in the document. */
function hasAnnotation(value: unknown, terms: string[]): boolean {
  if (Array.isArray(value)) return value.some((v) => hasAnnotation(v, terms))
  if (!isObject(value)) return false
  return Object.entries(value).some(
    ([k, v]) => terms.some((t) => k === t || k.startsWith(`${t}#`) || k.endsWith(t)) || hasAnnotation(v, terms),
  )
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/* ----------------------------------------------------------------- resolve */

function emptySchema(version: string): RawSchema {
  return {
    entityTypes: new Map(),
    complexTypes: new Set(),
    enumTypes: new Map(),
    aliases: new Map(),
    entitySets: [],
    version,
    applySupported: null,
  }
}

function resolve(raw: RawSchema): ServiceModel {
  /** `Alias.Type` → `Namespace.Type`; Edm and unknown names stay as they are */
  const qualify = (name: string): string => {
    const collection = /^Collection\((.+)\)$/.exec(name)
    if (collection) return `Collection(${qualify(collection[1])})`
    const dot = name.lastIndexOf('.')
    const ns = raw.aliases.get(name.slice(0, dot))
    return ns ? `${ns}${name.slice(dot)}` : name
  }

  const resolved = new Map<string, EntityTypeModel>()
  const typeModel = (name: string, seen = new Set<string>()): EntityTypeModel | undefined => {
    const qualified = qualify(name)
    const done = resolved.get(qualified)
    if (done) return done
    const type = raw.entityTypes.get(qualified)
    // A cycle in BaseType is invalid CSDL; stop instead of recursing forever.
    if (!type || seen.has(qualified)) return undefined
    seen.add(qualified)

    const base = type.baseType ? typeModel(type.baseType, seen) : undefined
    const own: PropertyModel[] = type.properties.map((p) => {
      const t = qualify(p.type)
      const element = /^Collection\((.+)\)$/.exec(t)?.[1]
      return {
        name: p.name,
        type: t,
        nullable: p.nullable,
        enumMembers: raw.enumTypes.get(t),
        structured: element !== undefined || raw.complexTypes.has(t),
      }
    })
    const navigation: NavigationModel[] = type.navigation.map((n) => {
      const t = qualify(n.type)
      const element = /^Collection\((.+)\)$/.exec(t)?.[1]
      return { name: n.name, target: element ?? t, collection: element !== undefined }
    })
    const model: EntityTypeModel = {
      name: qualified,
      // The key is declared once, on the root of the hierarchy.
      key: type.key.length > 0 ? type.key : (base?.key ?? []),
      properties: [...(base?.properties ?? []), ...own],
      navigationProperties: [...(base?.navigationProperties ?? []), ...navigation],
    }
    resolved.set(qualified, model)
    return model
  }

  const entitySets: EntitySetModel[] = []
  for (const set of raw.entitySets) {
    const entityType = typeModel(set.type)
    if (entityType) entitySets.push({ name: set.name, entityType })
  }
  entitySets.sort((a, b) => a.name.localeCompare(b.name))

  // Navigation targets need not be the type of any set; resolve them all.
  const entityTypes = new Map<string, EntityTypeModel>()
  for (const name of raw.entityTypes.keys()) {
    const t = typeModel(name)
    if (t) entityTypes.set(name, t)
  }
  return { version: raw.version, entitySets, entityTypes, applySupported: raw.applySupported }
}
