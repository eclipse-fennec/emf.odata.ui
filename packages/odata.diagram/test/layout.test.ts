import { describe, expect, it } from 'vitest'
import { focusLayout, overviewLayout } from '../src/layout'
import type { EntityTypeModel, ServiceModel } from '../../odata.core/src/types'

const prop = (name: string, type = 'Edm.String') => ({ name, type, nullable: true, structured: false })
const type = (name: string, navs: [string, string, boolean][] = [], props = [prop('Id', 'Edm.Int32')]): EntityTypeModel => ({
  name: `NS.${name}`,
  key: ['Id'],
  properties: props,
  navigationProperties: navs.map(([n, t, c]) => ({ name: n, target: `NS.${t}`, collection: c })),
})

const product = type('Product', [['Category', 'Category', false], ['Lines', 'Line', true], ['Self', 'Product', false]], [
  prop('Id', 'Edm.Int32'),
  prop('Tags', 'Collection(Edm.String)'),
  prop('Color', 'NS.Color'),
])
const category = type('Category', [['Products', 'Product', true]])
const line = type('Line', [['Product', 'Product', false]])
const order = type('Order', [['Lines', 'Line', true], ['Top', 'Product', false]])
const lonely = type('Lonely')

const model: ServiceModel = {
  version: '4.01',
  entitySets: [
    { name: 'Products', entityType: product },
    { name: 'Categories', entityType: category },
  ],
  entityTypes: new Map([product, category, line, order, lonely].map((t) => [t.name, t])),
  applySupported: null,
}

describe('focusLayout', () => {
  const { nodes, edges } = focusLayout(model, 'NS.Product')
  const at = (id: string) => nodes.find((n) => n.id === id)!.position.x

  it('puts the focus in the middle, what links to it left, what it links to right', () => {
    expect(at('NS.Product')).toBe(0)
    expect(at('NS.Category')).toBeGreaterThan(0)
    expect(at('NS.Line')).toBeGreaterThan(0)
    expect(at('NS.Order')).toBeLessThan(0)
    expect(nodes.some((n) => n.id === 'NS.Lonely')).toBe(false)
    expect(nodes.find((n) => n.id === 'NS.Product')!.data.focused).toBe(true)
  })

  it('draws one line per linked pair, no self-loops, marks to-many', () => {
    const ids = edges.map((e) => e.id)
    expect(ids).toContain('NS.Order/Top')
    expect(ids).not.toContain('NS.Product/Self')
    // Product.Category and its partner Category.Products share one line.
    expect(edges.filter((e) => [e.source, e.target].sort().join() === 'NS.Category,NS.Product')).toEqual([
      expect.objectContaining({ id: 'NS.Product/Category', label: 'Category [0..1] · Products [*]', collection: true }),
    ])
    expect(edges.find((e) => e.id === 'NS.Product/Lines')).toMatchObject({ label: 'Lines [*] · Product [0..1]' })
  })

  it('labels types short and knows the sets', () => {
    const d = nodes.find((n) => n.id === 'NS.Product')!.data
    expect(d.short).toBe('Product')
    expect(d.sets).toEqual(['Products'])
    expect(d.properties.map((p) => p.type)).toEqual(['Int32', 'String[]', 'Color'])
  })
})

describe('overviewLayout', () => {
  const { nodes, edges, capped } = overviewLayout(model)
  const index = (id: string) => nodes.findIndex((n) => n.id === id)

  it('places every type as a compact box, links without labels', () => {
    expect(nodes).toHaveLength(5)
    expect(nodes.every((n) => n.data.compact)).toBe(true)
    expect(edges.every((e) => e.label === '')).toBe(true)
    expect(capped).toBe(false)
  })

  it('starts with the best-connected type and keeps neighbours close, unlinked in a block below', () => {
    expect(nodes[0].id).toBe('NS.Product')
    expect(index('NS.Lonely')).toBe(4)
    const lowestLinked = Math.max(...nodes.slice(0, 4).map((n) => n.position.y))
    expect(nodes[4].position.y).toBeGreaterThan(lowestLinked)
    expect(nodes[0].data.propertyCount).toBe(3)
  })
})
