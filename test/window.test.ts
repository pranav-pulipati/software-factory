import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

const PYTHON = '/usr/bin/python3',
  here = existsSync(PYTHON) && spawnSync(PYTHON, ['-I', '-c', 'import PySide6.QtWebEngineWidgets']).status === 0
test('the window shows only a control centre on this machine', { skip: !here && 'no Qt web engine here' }, () => {
  for (const address of ['https://example.com/', 'http://192.168.1.4:4600/', 'file:///etc/passwd', '']) {
    const r = spawnSync(PYTHON, ['-I', new URL('../window/window.py', import.meta.url).pathname, '-'], {
      input: `${address}\n`,
      encoding: 'utf8',
      timeout: 20000,
      env: { ...process.env, QT_QPA_PLATFORM: 'offscreen' },
    })
    assert.equal(r.status, 1, address)
    assert.match(r.stderr, /only a control centre on this machine/)
  }
})
