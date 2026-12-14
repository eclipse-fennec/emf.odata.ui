import { describe, expect, it } from 'vitest'
import { readable } from '../src/columns'

describe('readable', () => {
  it('shows an empty collection as nothing', () => {
    expect(readable([])).toBe('')
    expect(readable(null)).toBe('')
  })

  it('shows a literal as its value and lists a collection', () => {
    expect(readable([{ value: 'Katalog', lang: 'de' }])).toBe('Katalog')
    expect(readable([{ value: 'a', lang: 'de' }, { value: 'b', lang: 'en' }])).toBe('a, b')
    expect(readable({ value: '2026-11-10T14:09:44Z', datatype: 'xsd:dateTime' })).toBe('2026-11-10T14:09:44Z')
  })

  it('names a structure by its label, else by its filled fields', () => {
    expect(readable({ about: 'https://x', name: [{ value: 'Stadt', lang: 'de' }], type: null })).toBe('Stadt')
    expect(readable({ about: 'https://x', title: [] })).toBe('https://x')
    expect(readable({ street: 'Hauptstr. 1', city: 'Jena', zip: null })).toBe('street: Hauptstr. 1; city: Jena')
  })
})
