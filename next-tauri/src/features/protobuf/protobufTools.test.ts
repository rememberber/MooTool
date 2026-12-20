import { describe, expect, it } from 'vitest'
import {
  convertProtobufBinary,
  decodeProtobuf,
  encodeProtobuf,
  formatProtoDefinition,
  inspectProtobufSchema,
  inspectWire
} from './protobufTools'

const schema = `syntax = "proto3";
package mootool.demo;

message Person {
  uint64 id = 1;
  string name = 2;
  repeated string tags = 3;
  Role role = 4;
}

enum Role {
  ROLE_UNSPECIFIED = 0;
  ADMIN = 1;
}`

describe('Protobuf tools', () => {
  it('discovers namespaced message types', () => {
    expect(inspectProtobufSchema(schema)).toEqual({
      messageNames: ['mootool.demo.Person'],
      packageName: 'mootool.demo'
    })
  })

  it('lists nested messages and checks missing definitions before the message name', () => {
    expect(inspectProtobufSchema('syntax = "proto3"; package example; message Outer { message Inner { string my_field = 1; } }'))
      .toEqual({ packageName: 'example', messageNames: ['example.Outer', 'example.Outer.Inner'] })
    expect(() => encodeProtobuf('', '', '{}', 'hex')).toThrow('.proto definition is required')
    expect(() => decodeProtobuf('invalid', '  ', '', 'hex')).toThrow('Message name is required')
  })

  it('encodes JSON and decodes it with lossless 64-bit strings', () => {
    const hex = encodeProtobuf(
      schema,
      'mootool.demo.Person',
      '{"id":7,"name":"MooTool","tags":["tauri"],"role":1}',
      'hex'
    )
    expect(hex).toMatch(/^[0-9a-f]+$/)
    expect(JSON.parse(decodeProtobuf(schema, 'mootool.demo.Person', hex, 'hex'))).toMatchObject({
      id: '7',
      name: 'MooTool',
      tags: ['tauri'],
      role: 'ADMIN'
    })
    expect(() => encodeProtobuf(schema, 'mootool.demo.Person', '{"id":"7"}', 'hex')).toThrow('id: integer|Long expected')
    expect(() => encodeProtobuf(schema, 'mootool.demo.Person', '{"role":"ADMIN"}', 'hex')).toThrow('role: enum value expected')
    expect(convertProtobufBinary(hex, 'hex', 'base64')).toMatch(/^[A-Za-z0-9+/]+=*$/)
  })

  it('inspects wire fields without a schema', () => {
    const hex = encodeProtobuf(schema, 'mootool.demo.Person', '{"id":7,"name":"Moo"}', 'hex')
    const output = inspectWire(hex, 'hex')
    expect(output).toContain('field=1')
    expect(output).toContain('wire_type=0 (Varint)')
    expect(output).toContain('value=7')
    expect(output).toContain('field=2')
    expect(output).toContain('value="Moo"')
  })

  it('formats compact proto definitions', () => {
    expect(formatProtoDefinition('syntax = "proto3"; message Person { string name = 1; int32 age = 2; }'))
      .toContain('message Person {\n  string name = 1;')
  })

  it('rejects malformed schema, JSON and binary input the same way as Electron', () => {
    expect(() => inspectProtobufSchema('message {')).toThrow("illegal type name '{' (line 1)")
    expect(encodeProtobuf(schema, 'mootool.demo.Person', '[]', 'hex')).toBe('')
    expect(() => decodeProtobuf(schema, 'mootool.demo.Person', 'abc', 'hex')).toThrow('Invalid Hex input')
    expect(() => convertProtobufBinary('***', 'base64', 'hex')).toThrow('Invalid Base64 input')
    expect(convertProtobufBinary('QQ', 'base64', 'hex')).toBe('41')
    expect(() => encodeProtobuf('', 'Person', '{}', 'hex')).toThrow('.proto definition is required')
    expect(() => encodeProtobuf(schema, '  ', '{}', 'hex')).toThrow('Message name is required')
  })
})
