import { describe, expect, it } from 'vitest'
import { parseMetadata } from '../src/metadata'

const XML = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="Trippin.Model" Alias="T" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EnumType Name="Gender"><Member Name="Male"/><Member Name="Female"/></EnumType>
      <ComplexType Name="Location"><Property Name="Address" Type="Edm.String"/></ComplexType>
      <EntityType Name="Base" Abstract="true">
        <Key><PropertyRef Name="Id"/></Key>
        <Property Name="Id" Type="Edm.Int32" Nullable="false"/>
      </EntityType>
      <EntityType Name="Person" BaseType="T.Base">
        <Property Name="UserName" Type="Edm.String"/>
        <Property Name="Gender" Type="T.Gender"/>
        <Property Name="Emails" Type="Collection(Edm.String)"/>
        <Property Name="Home" Type="Trippin.Model.Location"/>
        <NavigationProperty Name="Friends" Type="Collection(Trippin.Model.Person)"/>
      </EntityType>
    </Schema>
    <Schema Namespace="Trippin.Service" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityContainer Name="Container">
        <EntitySet Name="People" EntityType="Trippin.Model.Person"/>
        <EntitySet Name="Ghosts" EntityType="Trippin.Model.Nobody"/>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`

describe('parseMetadata — CSDL XML', () => {
  const model = parseMetadata(XML)
  const people = model.entitySets.find((s) => s.name === 'People')!

  it('reads the version and drops sets whose type is unknown', () => {
    expect(model.version).toBe('4.0')
    expect(model.entitySets.map((s) => s.name)).toEqual(['People'])
  })

  it('folds in the base type, key included, and resolves the alias', () => {
    expect(people.entityType.name).toBe('Trippin.Model.Person')
    expect(people.entityType.key).toEqual(['Id'])
    expect(people.entityType.properties.map((p) => p.name)).toEqual(['Id', 'UserName', 'Gender', 'Emails', 'Home'])
    expect(people.entityType.navigationProperties).toEqual([
      { name: 'Friends', target: 'Trippin.Model.Person', collection: true },
    ])
    expect(model.entityTypes.get('Trippin.Model.Person')).toBe(people.entityType)
    expect(model.entityTypes.has('Trippin.Model.Base')).toBe(true)
  })

  it('knows enums, collections and complex types', () => {
    const byName = Object.fromEntries(people.entityType.properties.map((p) => [p.name, p]))
    expect(byName.Gender.type).toBe('Trippin.Model.Gender')
    expect(byName.Gender.enumMembers).toEqual(['Male', 'Female'])
    expect(byName.Emails.structured).toBe(true)
    expect(byName.Home.structured).toBe(true)
    expect(byName.UserName.structured).toBe(false)
    expect(byName.Id.nullable).toBe(false)
    expect(byName.UserName.nullable).toBe(true)
  })

  it('rejects what is not CSDL', () => {
    expect(() => parseMetadata('<html><body>Login</body')).toThrow(/neither CSDL JSON nor/)
  })
})

describe('parseMetadata — CSDL JSON', () => {
  const model = parseMetadata(
    JSON.stringify({
      $Version: '4.01',
      $EntityContainer: 'Shop.Container',
      Shop: {
        $Alias: 'S',
        Color: { $Kind: 'EnumType', Red: 0, Green: 1 },
        Product: {
          $Kind: 'EntityType',
          $Key: ['ID'],
          ID: { $Type: 'Edm.Int64' },
          Name: { $Nullable: true },
          Color: { $Type: 'S.Color' },
          Tags: { $Collection: true },
          Category: { $Kind: 'NavigationProperty', $Type: 'Shop.Category' },
        },
        Container: { $Kind: 'EntityContainer', Products: { $Collection: true, $Type: 'Shop.Product' } },
      },
    }),
  )

  it('reads sets, key, types and the JSON defaults', () => {
    const products = model.entitySets[0]
    expect(model.version).toBe('4.01')
    expect(products.name).toBe('Products')
    expect(products.entityType.key).toEqual(['ID'])
    const byName = Object.fromEntries(products.entityType.properties.map((p) => [p.name, p]))
    expect(byName.Name.type).toBe('Edm.String')
    expect(byName.Name.nullable).toBe(true)
    expect(byName.ID.nullable).toBe(false)
    expect(byName.Color.enumMembers).toEqual(['Red', 'Green'])
    expect(byName.Tags).toMatchObject({ type: 'Collection(Edm.String)', structured: true })
    expect(products.entityType.navigationProperties).toEqual([
      { name: 'Category', target: 'Shop.Category', collection: false },
    ])
  })
})

describe('parseMetadata — $apply announcement', () => {
  const xml = (annotation: string, include = '') => `<?xml version="1.0"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:Reference Uri="x">${include}</edmx:Reference>
  <edmx:DataServices>
    <Schema Namespace="S" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityContainer Name="C">${annotation}</EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`

  it('says nothing when nothing is announced', () => {
    expect(parseMetadata(xml('')).applySupported).toBeNull()
  })

  it('finds the term under its namespace and under an alias', () => {
    expect(parseMetadata(xml('<Annotation Term="Org.OData.Aggregation.V1.ApplySupported"/>')).applySupported).toBe(true)
    const aliased = xml(
      '<Annotation Term="Agg.ApplySupported"/>',
      '<edmx:Include Namespace="Org.OData.Aggregation.V1" Alias="Agg"/>',
    )
    expect(parseMetadata(aliased).applySupported).toBe(true)
    // An alias nobody declared is not the term.
    expect(parseMetadata(xml('<Annotation Term="Agg.ApplySupported"/>')).applySupported).toBeNull()
  })

  it('finds it in CSDL JSON', () => {
    const json = {
      $Version: '4.01',
      $Reference: { x: { $Include: [{ $Namespace: 'Org.OData.Aggregation.V1', $Alias: 'Aggregation' }] } },
      S: { C: { $Kind: 'EntityContainer', '@Aggregation.ApplySupported': {} } },
    }
    expect(parseMetadata(JSON.stringify(json)).applySupported).toBe(true)
  })
})
