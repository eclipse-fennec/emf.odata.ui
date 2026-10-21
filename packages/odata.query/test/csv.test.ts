import { describe, expect, it } from 'vitest'
import { columnsFor } from '../src/columns'
import { toCsv } from '../src/csv'
import type { EntityTypeModel, ServiceModel } from '../../odata.core/src/types'

const prop = (name: string, type = 'Edm.String') => ({ name, type, nullable: true, structured: false })

const category: EntityTypeModel = { name: 'NS.Category', key: ['Id'], properties: [prop('Id'), prop('Title')], navigationProperties: [] }
const product: EntityTypeModel = {
  name: 'NS.Product',
  key: ['Id'],
  properties: [prop('Id', 'Edm.Int32'), prop('Name'), prop('Price', 'Edm.Decimal')],
  navigationProperties: [
    { name: 'Category', target: 'NS.Category', collection: false },
    { name: 'Reviews', target: 'NS.Review', collection: true },
  ],
}
const model: ServiceModel = {
  version: '4.01',
  entitySets: [{ name: 'Products', entityType: product }],
  entityTypes: new Map([
    [product.name, product],
    [category.name, category],
  ]),
  applySupported: null,
}

describe('toCsv', () => {
  it('writes what the table shows, quoted where needed, expanded links spread out', () => {
    const rows = [
      { Id: 1, Name: 'Milk; fresh', Price: 1.2, Category: { Id: 9, Title: 'Dairy' }, Reviews: [{ s: 5 }] },
      { Id: 2, Name: 'Say "cheese"', Price: null, Category: null, Reviews: [] },
    ]
    const columns = columnsFor({
      rows,
      type: product,
      select: ['Name', 'Price'],
      expand: [
        { navigation: 'Category', select: ['Title'] },
        { navigation: 'Reviews', select: [] },
      ],
      group: null,
      model,
    })
    expect(toCsv(columns, rows)).toBe(
      'Id;Name;Price;Category/Title;Reviews\r\n' +
        '1;"Milk; fresh";1.2;Dairy;"[{""s"":5}]"\r\n' +
        '2;"Say ""cheese""";;;[]\r\n',
    )
  })

  it('gives a to-many link the columns of its entries, nested $select first', () => {
    const rows = [{ Id: 1, Reviews: [{ Stars: 5, Text: 'ok' }, { Stars: 3, Text: 'meh' }] }, { Id: 2, Reviews: [] }]
    const columnsOf = (select: string[]) =>
      columnsFor({ rows, type: product, select: [], expand: [{ navigation: 'Reviews', select }], group: null, model })
    const reviews = columnsOf([]).find((c) => c.key === 'Reviews')!
    expect(reviews.text(rows[0])).toBe('2 Einträge')
    expect(reviews.entries!.columns.map((c) => c.key)).toEqual(['Stars', 'Text'])
    expect(reviews.entries!.of(rows[0]).map((e) => reviews.entries!.columns[0].text(e))).toEqual(['5', '3'])
    expect(columnsOf(['Text']).find((c) => c.key === 'Reviews')!.entries!.columns.map((c) => c.key)).toEqual(['Text'])
  })

  it('flattens grouped rows by their paths', () => {
    const rows = [{ Category: { Title: 'Dairy' }, Total: 5.7, Anzahl: 2 }]
    const columns = columnsFor({
      rows,
      type: product,
      select: [],
      expand: [],
      group: { by: ['Category/Title'], aggregates: [{ property: 'Price', method: 'sum', alias: 'Total' }], count: true },
      model,
    })
    expect(toCsv(columns, rows)).toBe('Category/Title;Total;Anzahl\r\nDairy;5.7;2\r\n')
  })
})
