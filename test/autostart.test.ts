import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { unitText } from '../src/server/autostart.ts'

test('the unit that starts Factory at sign-in is accepted by systemd, whatever is in the paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory unit-'))
  try {
    const text = unitText({
      node: process.execPath,
      cli: '/srv/50% "odd" $HOME/cli.ts',
      path: '/usr/bin:/a b',
      env: { FACTORY_PORT: '4601', FACTORY_HOME: undefined },
    })
    assert.match(text, /^ExecStart=.* "\/srv\/50%% \\"odd\\" \$\$HOME\/cli\.ts" serve$/m)
    assert.match(text, /^Environment="PATH=\/usr\/bin:\/a b"$/m)
    assert.match(text, /^Environment="FACTORY_PORT=4601"$/m)
    assert.doesNotMatch(text, /FACTORY_HOME/)
    writeFileSync(join(dir, 'software-factory.service'), text)
    execFileSync('systemd-analyze', ['--user', 'verify', join(dir, 'software-factory.service')], { stdio: 'pipe' })
    assert.throws(() => unitText({ node: '/n', cli: '/a\nExecStartPre=/bin/evil', path: '', env: {} }), /line break/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
