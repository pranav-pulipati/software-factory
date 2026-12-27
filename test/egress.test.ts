import assert from 'node:assert/strict'
import { test } from 'node:test'
import { privateAddress } from '../src/sandbox/egress.ts'

test('the proxy reaches public addresses of both families and no private one, however it is written', () => {
  for (const ip of ['104.16.1.34', '2606:4700::6810:122', '::ffff:104.16.1.34']) assert.equal(privateAddress(ip), false, ip)
  for (const ip of [
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '::',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
    '::ffff:c0a8:101',
  ])
    assert.equal(privateAddress(ip), true, ip)
})
