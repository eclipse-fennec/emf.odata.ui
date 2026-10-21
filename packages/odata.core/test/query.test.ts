import { describe, expect, it } from 'vitest'
import { buildUrl, emptyQuery, literal, normalizeServiceRoot, QueryError } from '../src/query'
import type { PropertyModel, ServiceModel } from '../src/types'

const prop = (name: string, type: string, extra: Partial<PropertyModel> = {}): PropertyModel => ({
  name,
  type,
  nullable: true,
  structured: false,
  ...extra,
})

const model: ServiceModel = {
  version: '4.01',
  entitySets: [
    {
      name: 'People',
      entityType: {
        name: 'NS.Person',
        key: ['Id'],
        navigationProperties: [],
        properties: [
          prop('Id', 'Edm.Int32', { nullable: false }),
          prop('Name', 'Edm.String'),
          prop('Born', 'Edm.Date'),
          prop('Gender', 'NS.Gender', { enumMembers: ['Male', 'Female'] }),
          prop('Emails', 'Collection(Edm.String)', { structured: true }),
        ],
      },
    },
  ],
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
