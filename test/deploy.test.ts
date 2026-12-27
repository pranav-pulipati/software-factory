import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { checkTarget, deployTo } from '../src/ops/remote.ts'

test('a server is named as for ssh, and nothing in the name can become an option or a command', () => {
  assert.deepEqual(checkTarget({ host: ' me@box.example.com ', port: '8080' }), { host: 'me@box.example.com', port: 8080 })
  checkTarget({ host: 'box', port: 2000 })
  for (const host of ['-oProxyCommand=x', 'a b', 'a;b', 'me@-x', '', '$(x)', 'a\nb'])
    assert.throws(() => checkTarget({ host, port: 8080 }), /as you would to ssh/)
  for (const port of [80, 70000, 'x', undefined]) assert.throws(() => checkTarget({ host: 'box', port }), /port/)
})

// A real ssh server on loopback with a key of its own, and real containers. Needs sshd, podman and a base image, so it is asked for.
test(
  'a version goes to a server, keeps its data, and a broken one gives way to the version before it',
  { skip: !process.env.FACTORY_LIVE_DEPLOY && 'set FACTORY_LIVE_DEPLOY=1' },
  async () => {
    const dir = mkdtempSync(join(homedir(), '.cache/factory-test/ssh-')),
      port = 22000 + Math.floor(Math.random() * 900),
      app = 23000 + Math.floor(Math.random() * 900),
      project = `deploytest-${port}`,
      n = `factory-${project}`
    const key = (f: string) => execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(dir, f)])
    key('host')
    key('me')
    writeFileSync(
      join(dir, 'cfg'),
      `Port ${port}\nListenAddress 127.0.0.1\nHostKey ${dir}/host\nAuthorizedKeysFile ${dir}/me.pub\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nStrictModes no\nPidFile none\nAllowUsers ${userInfo().username}\n`,
    )
    writeFileSync(join(dir, 'known'), `[127.0.0.1]:${port} ${readFileSync(join(dir, 'host.pub'), 'utf8')}`)
    const sshd = spawn('/usr/bin/sshd', ['-D', '-e', '-f', join(dir, 'cfg')], { stdio: 'ignore' })
    await new Promise((r) => setTimeout(r, 700))
    const options = [
      '-F',
      '/dev/null',
      '-p',
      String(port),
      '-i',
      join(dir, 'me'),
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      `UserKnownHostsFile=${dir}/known`,
    ]
    const ship = (version: number, body: string, secrets: Record<string, string> = {}) =>
      deployTo(
        { host: '127.0.0.1', port: app },
        {
          project,
          version,
          health: '/health',
          secrets,
          recipe: `FROM ${process.env.FACTORY_LIVE_DEPLOY === '1' ? 'docker.io/library/node:26-slim' : process.env.FACTORY_LIVE_DEPLOY}\nWORKDIR /app\nCOPY . .\nRUN mkdir -p /data && chown 1000:1000 /data\nUSER 1000:1000\nENV DATA_DIR=/data\nVOLUME /data\nCMD ["node", "s.cjs"]\n`,
          source: async (to) => {
            mkdirSync(to, { recursive: true })
            writeFileSync(join(to, 's.cjs'), body)
          },
        },
        undefined,
        options,
      )
    const serve = (v: number) =>
      `const fs=require('fs'),f='/data/n';require('http').createServer((q,s)=>{if(q.url==='/add')fs.writeFileSync(f,String(+(fs.existsSync(f)?fs.readFileSync(f):0)+1));let ro='';try{fs.writeFileSync('/app/x','')}catch{ro='ro'};s.end('v${v} '+(fs.existsSync(f)?fs.readFileSync(f):0)+' '+(process.env.API_KEY||'')+' '+ro)}).listen(process.env.PORT,process.env.HOST)`
    const ask = async (p = '/') => (await fetch(`http://127.0.0.1:${app}${p}`)).text()
    try {
      assert.equal((await ship(1, serve(1), { API_KEY: "a'b $c" })).engine, 'podman')
      assert.equal(await ask('/add'), "v1 1 a'b $c ro")
      await ship(2, serve(2))
      assert.equal(await ask('/add'), 'v2 2  ro')
      await assert.rejects(
        ship(3, `require('fs').writeFileSync('/data/n','999');console.log('no luck');process.exit(1)`),
        /did not answer[\s\S]*runs again with the data it had[\s\S]*no luck/,
      )
      assert.equal(await ask(), 'v2 2  ro')
      await ship(4, serve(4))
      assert.equal(await ask('/add'), 'v4 3  ro')
      assert.equal(execFileSync('podman', ['ps', '-a', '--filter', `name=${n}`, '--format', '{{.Names}}'], { encoding: 'utf8' }).trim(), n)
      rmSync(join(dir, 'known'))
      await assert.rejects(ship(5, serve(5)), /Host key verification failed/)
    } finally {
      sshd.kill()
      for (const a of [
        ['rm', '-f', n, `${n}-old`],
        ['volume', 'rm', '-f', n],
        ['rmi', '-f', ...[1, 2, 3, 4].map((v) => `factory/${project}:v${v}`)],
      ])
        try {
          execFileSync('podman', a, { stdio: 'ignore' })
        } catch {
          /* not there */
        }
      rmSync(join(homedir(), `.config/factory/${project}.env`), { force: true })
      rmSync(join(homedir(), `.local/share/factory/${project}.tar`), { force: true })
      rmSync(dir, { recursive: true, force: true })
    }
  },
)
