import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import launcherModule from '../scripts/dev-stack.cjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const rootDir = path.resolve(__dirname, '..')
const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
const launcher = launcherModule
const rootPageSource = fs.readFileSync(path.join(rootDir, 'src/app/page.tsx'), 'utf8')
const homeScreenSource = fs.readFileSync(path.join(rootDir, 'src/components/home/jaroo-home-screen.tsx'), 'utf8')

class FakeChild extends EventEmitter {
  constructor(name, pid) {
    super()
    this.name = name
    this.pid = pid
    this.kills = []
    this.killed = false
    this.exitCode = null
  }

  kill(signal) {
    this.kills.push(signal)
    this.killed = true
    return true
  }
}

class FakeProcess extends EventEmitter {
  constructor() {
    super()
    this.platform = 'linux'
    this.env = { PATH: process.env.PATH }
    this.exitCode = undefined
    this.killCalls = []
  }

  cwd() {
    return rootDir
  }

  kill(pid, signal) {
    this.killCalls.push({ pid, signal })
    return true
  }
}

test('root dev script launches the stack launcher instead of web-only dev', () => {
  assert.equal(packageJson.scripts.dev, 'node scripts/dev-stack.cjs')
})

test('root entry opens home and home does not force empty guests to screenshot', () => {
  assert.match(rootPageSource, /redirect\('\/home'\)/)
  assert.doesNotMatch(homeScreenSource, /router\.replace\('\/screenshot'\)/)
  assert.match(rootPageSource, /redirect\(`\/auth\/callback\?\$\{query\.toString\(\)\}`\)/)
})

test('root test script runs root smoke tests and key workspace package suites', () => {
  // deepscan-runtime-core(회복 예측·위원회 LLM·safe-json) 포함 — 커버리지 공백 수정(2026-11-02).
  // paper-trade(node:test 28개)는 2026-11-16 사이드카 배선부터 체인에 편입.
  assert.equal(
    packageJson.scripts.test,
    'node --test tests/*.test.mjs && npm run test:web:ts && npm run test:crawler && npm run test:instrument-core && npm run test:runtime-core && npm run test:paper-trade && npm run test:ai-trader',
  )
  assert.equal(packageJson.scripts['test:web:ts'], 'node scripts/run-web-ts-tests.cjs')
  assert.equal(packageJson.scripts['test:runtime-core'], 'npm --prefix packages/deepscan-runtime-core run test')
  assert.equal(packageJson.scripts['test:paper-trade'], 'npm --prefix packages/paper-trade run test')
  // ai-trader(node:test 23개)는 2026-11-23 Node 사이드카 전환(#378)부터 체인에 편입.
  // scripts/ai-trader/test(덤프 골든·소스 레지스트리 20개)는 2026-12-01 레지스트리 도입(#396)부터 편입 —
  // 캐릭터 시드(.ts)를 import 하므로 transform 플래그가 필요하다.
  assert.equal(
    packageJson.scripts['test:ai-trader'],
    'npm --prefix packages/ai-trader run test && node --experimental-transform-types --disable-warning=ExperimentalWarning --test "scripts/ai-trader/test/*.test.mjs"',
  )
})

test('dev stack launcher starts web, crawler and paper-trade dev scripts and stops siblings on exit', () => {
  const spawns = []
  const fakeProcess = new FakeProcess()
  const fakeChildren = new Map()

  launcher.runDevStack({
    cwd: rootDir,
    processImpl: fakeProcess,
    spawnImpl(command, args, options) {
      const child = new FakeChild(args[1])
      fakeChildren.set(args[1], child)
      spawns.push({ command, args, options, child })
      return child
    },
  })

  assert.deepEqual(
    spawns.map(({ command, args, options }) => ({ command, args, cwd: options.cwd, stdio: options.stdio })),
    [
      { command: 'npm', args: ['run', 'dev:web'], cwd: rootDir, stdio: 'inherit' },
      { command: 'npm', args: ['run', 'dev:crawler'], cwd: rootDir, stdio: 'inherit' },
      { command: 'npm', args: ['run', 'dev:paper-trade'], cwd: rootDir, stdio: 'inherit' },
      { command: 'npm', args: ['run', 'dev:ai-trader'], cwd: rootDir, stdio: 'inherit' },
    ],
  )

  fakeChildren.get('dev:web').emit('exit', 0, null)

  assert.deepEqual(fakeChildren.get('dev:crawler').kills, ['SIGTERM'])
  assert.deepEqual(fakeChildren.get('dev:paper-trade').kills, ['SIGTERM'])
  assert.deepEqual(fakeChildren.get('dev:ai-trader').kills, ['SIGTERM'])
  assert.equal(fakeProcess.exitCode, 0)
})

test('dev stack launcher forwards SIGINT to all child processes', () => {
  const fakeProcess = new FakeProcess()
  const fakeChildren = []

  launcher.runDevStack({
    cwd: rootDir,
    processImpl: fakeProcess,
    spawnImpl(_command, args) {
      const child = new FakeChild(args[1])
      fakeChildren.push(child)
      return child
    },
  })

  fakeProcess.emit('SIGINT')

  assert.deepEqual(fakeChildren.map((child) => child.kills), [['SIGINT'], ['SIGINT'], ['SIGINT'], ['SIGINT']])
  assert.equal(fakeProcess.exitCode, 130)
})

test('dev stack launcher escalates repeated shutdown signals to SIGKILL across child process groups', () => {
  const fakeProcess = new FakeProcess()
  const spawns = []

  launcher.runDevStack({
    cwd: rootDir,
    processImpl: fakeProcess,
    spawnImpl(_command, args, options) {
      const child = new FakeChild(args[1], spawns.length + 100)
      spawns.push({ child, options })
      return child
    },
  })

  fakeProcess.emit('SIGINT')
  fakeProcess.emit('SIGINT')

  assert.deepEqual(
    spawns.map(({ options }) => options.detached),
    [true, true, true, true],
  )
  assert.deepEqual(fakeProcess.killCalls, [
    { pid: -100, signal: 'SIGINT' },
    { pid: -101, signal: 'SIGINT' },
    { pid: -102, signal: 'SIGINT' },
    { pid: -103, signal: 'SIGINT' },
    { pid: -100, signal: 'SIGKILL' },
    { pid: -101, signal: 'SIGKILL' },
    { pid: -102, signal: 'SIGKILL' },
    { pid: -103, signal: 'SIGKILL' },
  ])
})
