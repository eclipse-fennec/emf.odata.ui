import { describe, expect, it } from 'vitest'
import {
  aggregateMethods,
  buildUrl,
  completeQuery,
  emptyQuery,
  keyPredicate,
  literal,
  normalizeServiceRoot,
  propertyPaths,
  QueryError,
  resolveTarget,
} from '../src/query'
import type { EntityTypeModel, PropertyModel, ServiceModel } from '../src/types'

const prop = (name: string, type: string, extra: Partial<PropertyModel> = {}): PropertyModel => ({
  name,
  type,
  nullable: true,
  structured: false,
  ...extra,
})

const category: EntityTypeModel = {
  name: 'NS.Category',
  key: ['Id'],
  properties: [prop('Id', 'Edm.Int32', { nullable: false }), prop('Title', 'Edm.String')],
  navigationProperties: [{ name: 'Members', target: 'NS.Person', collection: true }],
}

const person: EntityTypeModel = {
  name: 'NS.Person',
  key: ['Id'],
  navigationProperties: [
    { name: 'Category', target: 'NS.Category', collection: false },
    { name: 'Friends', target: 'NS.Person', collection: true },
    { name: 'Manager', target: 'NS.Person', collection: false },
  ],
  properties: [
    prop('Id', 'Edm.Int32', { nullable: false }),
    prop('Name', 'Edm.String'),
    prop('Born', 'Edm.Date'),
    prop('Gender', 'NS.Gender', { enumMembers: ['Male', 'Female'] }),
    prop('Emails', 'Collection(Edm.String)', { structured: true }),
    prop('Salary', 'Edm.Decimal'),
  ],
}

const model: ServiceModel = {
  version: '4.01',
  entitySets: [{ name: 'People', entityType: person }],
  applySupported: null,
  entityTypes: new Map([
    [person.name, person],
    [category.name, category],
  ]),
}

describe('normalizeServiceRoot', () => {
  it.each([
    ['https://x/odata/', 'https://x/odata'],
    ['https://x/odata/$metadata', 'https://x/odata'],
    ['  https://x/odata/$metadata?$format=json ', 'https://x/odata'],
  ])('%s → %s', (input, out) => expect(normalizeServiceRoot(input)).toBe(out))
})

describe('buildUrl', () => {
  it('builds every option, readable and encoded', () => {
    const q = emptyQuery('People')
    q.select = ['Id', 'Name']
    q.filters = [
      { property: 'Name', operator: 'contains', value: "O'Brien" },
      { property: 'Born', operator: 'ge', value: '1990-01-01' },
    ]
    q.orderBy = [{ property: 'Name', descending: true }]
    q.top = 10
    q.skip = 20
    expect(buildUrl('https://x/odata/', model, q)).toBe(
      'https://x/odata/People?$select=Id,Name' +
        "&$filter=contains(Name,'O''Brien')%20and%20Born%20ge%201990-01-01" +
        '&$orderby=Name%20desc&$top=10&$skip=20&$count=true',
    )
  })

  it('joins conditions with or and ands a raw expression', () => {
    const q = { ...emptyQuery('People'), top: null, count: false }
    q.filters = [
      { property: 'Id', operator: 'eq', value: '1' },
      { property: 'Name', operator: 'null', value: '' },
    ]
    q.join = 'or'
    q.rawFilter = 'year(Born) eq 2000'
    expect(decodeURIComponent(buildUrl('https://x', model, q))).toBe(
      'https://x/People?$filter=(Id eq 1 or Name eq null) and (year(Born) eq 2000)',
    )
  })

  it('omits what is not set', () => {
    expect(buildUrl('https://x', model, { ...emptyQuery('People'), top: null, count: false })).toBe('https://x/People')
  })

  it('refuses unknown sets, structured properties and text functions on non-text', () => {
    expect(() => buildUrl('https://x', model, emptyQuery('Nope'))).toThrow(QueryError)
    const q = emptyQuery('People')
    q.filters = [{ property: 'Emails', operator: 'eq', value: 'a' }]
    expect(() => buildUrl('https://x', model, q)).toThrow(/strukturiert/)
    q.filters = [{ property: 'Id', operator: 'contains', value: '1' }]
    expect(() => buildUrl('https://x', model, q)).toThrow(/nur auf Text/)
  })
})

describe('navigation', () => {
  it('filters and orders through to-one navigation', () => {
    const q = { ...emptyQuery('People'), top: null, count: false }
    q.filters = [{ property: 'Category/Title', operator: 'eq', value: 'A' }]
    q.orderBy = [{ property: 'Manager/Name', descending: false }]
    expect(decodeURIComponent(buildUrl('https://x', model, q))).toBe(
      "https://x/People?$filter=Category/Title eq 'A'&$orderby=Manager/Name",
    )
  })

  it('refuses to step through to-many navigation', () => {
    const q = emptyQuery('People')
    q.filters = [{ property: 'Friends/Name', operator: 'eq', value: 'A' }]
    expect(() => buildUrl('https://x', model, q)).toThrow(/any\/all/)
  })

  it('expands with and without a nested $select', () => {
    const q = { ...emptyQuery('People'), top: null, count: false }
    q.expand = [
      { navigation: 'Category', select: ['Title'] },
      { navigation: 'Friends', select: [] },
    ]
    expect(buildUrl('https://x', model, q)).toBe('https://x/People?$expand=Category($select=Title),Friends')
    q.expand = [{ navigation: 'Category', select: ['Nope'] }]
    expect(() => buildUrl('https://x', model, q)).toThrow(/Nope/)
  })

  it('lists reachable paths, to-one only and without cycles', () => {
    const paths = propertyPaths(model, person).map((p) => p.path)
    expect(paths).toContain('Name')
    expect(paths).toContain('Category/Title')
    expect(paths).not.toContain('Emails')
    // Manager is a Person again: that would loop, and Friends is to-many.
    expect(paths.some((p) => p.startsWith('Manager/') || p.startsWith('Friends/'))).toBe(false)
  })

  it('completes a query from an older link', () => {
    expect(completeQuery({ entitySet: 'People', top: 5 })).toMatchObject({ entitySet: 'People', top: 5, expand: [] })
  })
})

describe('following links', () => {
  it('builds key predicates from rows, single and composite', () => {
    expect(keyPredicate(person, { Id: 7, Name: 'x' })).toBe('7')
    expect(keyPredicate(category, { Id: 3 })).toBe('3')
    const line: EntityTypeModel = {
      name: 'NS.Line',
      key: ['Order', 'Code'],
      navigationProperties: [],
      properties: [prop('Order', 'Edm.Int32'), prop('Code', 'Edm.String')],
    }
    expect(keyPredicate(line, { Order: 1, Code: "O'B" })).toBe("Order=1,Code='O''B'")
    expect(keyPredicate(line, { Order: 1 })).toBeNull()
  })

  it('resolves steps to the target type and whether it is a collection', () => {
    const q = completeQuery({ entitySet: 'People', steps: [{ key: '7', navigation: 'Friends' }] })
    expect(resolveTarget(model, q)).toMatchObject({ type: person, collection: true, path: 'People(7)/Friends' })
    q.steps = [{ key: '7', navigation: 'Category' }, { key: null, navigation: 'Members' }]
    expect(resolveTarget(model, q)).toMatchObject({ collection: true, path: 'People(7)/Category/Members' })
    q.steps = [{ key: null, navigation: 'Category' }]
    expect(() => resolveTarget(model, q)).toThrow(/Schlüssel/)
  })

  it('queries along the path; a single entity takes only $select and $expand', () => {
    const many = completeQuery({
      entitySet: 'People',
      steps: [{ key: "7", navigation: 'Friends' }],
      filters: [{ property: 'Name', operator: 'eq', value: 'A' }],
      top: 5,
      count: false,
    })
    expect(decodeURIComponent(buildUrl('https://x', model, many))).toBe(
      "https://x/People(7)/Friends?$filter=Name eq 'A'&$top=5",
    )
    const one = completeQuery({
      entitySet: 'People',
      steps: [{ key: '7', navigation: 'Category' }],
      select: ['Title'],
      filters: [{ property: 'Title', operator: 'eq', value: 'A' }],
      top: 5,
    })
    expect(buildUrl('https://x', model, one)).toBe('https://x/People(7)/Category?$select=Id,Title')
  })

  it('keeps the key in a $select so rows can be followed', () => {
    const q = { ...emptyQuery('People'), top: null, count: false, select: ['Name'] }
    expect(buildUrl('https://x', model, q)).toBe('https://x/People?$select=Id,Name')
  })

  it('encodes string keys in the path', () => {
    const q = completeQuery({ entitySet: 'People', steps: [{ key: "'a b'", navigation: 'Friends' }], top: null, count: false })
    expect(buildUrl('https://x', model, q)).toBe("https://x/People('a%20b')/Friends")
  })
})

describe('$apply', () => {
  const grouped = () => ({ ...emptyQuery('People'), top: null, count: false })

  it('groups by paths, aggregates and counts', () => {
    const q = grouped()
    q.group = {
      by: ['Category/Title', 'Gender'],
      aggregates: [{ property: 'Salary', method: 'sum', alias: 'Total' }],
      count: true,
    }
    expect(buildUrl('https://x', model, q)).toBe(
      'https://x/People?$apply=groupby((Category/Title,Gender),aggregate(Salary%20with%20sum%20as%20Total,$count%20as%20Anzahl))',
    )
  })

  it('moves the filter before the grouping and drops $select and $expand', () => {
    const q = grouped()
    q.select = ['Name']
    q.expand = [{ navigation: 'Category', select: [] }]
    q.filters = [{ property: 'Name', operator: 'startswith', value: 'A' }]
    q.group = { by: ['Gender'], aggregates: [], count: true }
    q.orderBy = [{ property: 'Anzahl', descending: true }]
    expect(decodeURIComponent(buildUrl('https://x', model, q))).toBe(
      "https://x/People?$apply=filter(startswith(Name,'A'))/groupby((Gender),aggregate($count as Anzahl))&$orderby=Anzahl desc",
    )
  })

  it('aggregates the whole set without groupby, and lists distinct values without aggregates', () => {
    const q = grouped()
    q.group = { by: [], aggregates: [{ property: 'Salary', method: 'average', alias: 'Mean' }], count: false }
    expect(decodeURIComponent(buildUrl('https://x', model, q))).toBe('https://x/People?$apply=aggregate(Salary with average as Mean)')
    q.group = { by: ['Gender'], aggregates: [], count: false }
    expect(decodeURIComponent(buildUrl('https://x', model, q))).toBe('https://x/People?$apply=groupby((Gender))')
  })

  it('refuses what cannot be computed or named', () => {
    const q = grouped()
    q.group = { by: [], aggregates: [], count: false }
    expect(() => buildUrl('https://x', model, q)).toThrow(/mindestens/)
    q.group = { by: [], aggregates: [{ property: 'Name', method: 'sum', alias: 'S' }], count: false }
    expect(() => buildUrl('https://x', model, q)).toThrow(/sum geht nicht/)
    q.group = { by: [], aggregates: [{ property: 'Salary', method: 'sum', alias: '1x' }], count: false }
    expect(() => buildUrl('https://x', model, q)).toThrow(/Spaltenname/)
    q.group = { by: [], aggregates: [{ property: 'Salary', method: 'sum', alias: 'Anzahl' }], count: true }
    expect(() => buildUrl('https://x', model, q)).toThrow(/doppelt/)
    q.group = { by: ['Gender'], aggregates: [], count: true }
    q.orderBy = [{ property: 'Name', descending: false }]
    expect(() => buildUrl('https://x', model, q)).toThrow(/weder gruppiert/)
  })

  it('offers sums only on numbers', () => {
    expect(aggregateMethods(prop('P', 'Edm.Int32'))).toContain('sum')
    expect(aggregateMethods(prop('P', 'Edm.String'))).toEqual(['min', 'max', 'countdistinct'])
    expect(aggregateMethods(prop('P', 'Edm.Boolean'))).toEqual(['countdistinct'])
  })
})

describe('literal', () => {
  it.each([
    ['Edm.String', "it's", "'it''s'"],
    ['Edm.Int64', '-42', '-42'],
    ['Edm.Decimal', '3.5', '3.5'],
    ['Edm.Double', '1e-3', '1e-3'],
    ['Edm.Boolean', 'true', 'true'],
    ['Edm.Date', '2024-02-29', '2024-02-29'],
    ['Edm.DateTimeOffset', '2024-02-29', '2024-02-29T00:00:00Z'],
    ['Edm.DateTimeOffset', '2024-02-29T10:00:00+01:00', '2024-02-29T10:00:00+01:00'],
    ['Edm.Duration', 'PT1H', "duration'PT1H'"],
    ['Edm.Guid', '01234567-89ab-cdef-0123-456789abcdef', '01234567-89ab-cdef-0123-456789abcdef'],
  ])('%s %s → %s', (type, value, out) => expect(literal(prop('P', type), value)).toBe(out))

  it('reads a zone-less datetime-local value as local time', () => {
    const out = literal(prop('P', 'Edm.DateTimeOffset'), '2024-02-29T10:30')
    expect(out).toBe(new Date('2024-02-29T10:30').toISOString().replace('.000Z', 'Z'))
  })

  it('qualifies enum members and rejects unknown ones', () => {
    const gender = prop('Gender', 'NS.Gender', { enumMembers: ['Male', 'Female'] })
    expect(literal(gender, 'Female')).toBe("NS.Gender'Female'")
    expect(() => literal(gender, 'Other')).toThrow(QueryError)
  })

  it.each([
    ['Edm.Int32', '1.5'],
    ['Edm.Boolean', 'yes'],
    ['Edm.Date', '31.01.2024'],
    ['Edm.Guid', 'nope'],
  ])('rejects %s %s', (type, value) => expect(() => literal(prop('P', type), value)).toThrow(QueryError))
})
