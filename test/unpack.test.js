// A package unpacking itself, on a stand-in list in a work folder of its
// own (made here, removed after): its sources hold a stand-in package, its
// list naming haiccing/base-runtime-minimal and itself, and a stand-in
// runtime bundle under that name, made here with bare-bundle, its main
// importing a fixture (test/fixtures/): one that takes the lock and commits
// a real record, one that fails saying why, one that takes the lock and
// never commits; or a main that dies at once.
// Each runtime started is stopped, nothing left running.
import test from 'brittle'
import Bundle from 'bare-bundle'
import fs, { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, statSync, openSync, closeSync } from 'bare-fs'
import { join } from 'bare-path'
import os from 'bare-os'
import { pathToFileURL } from 'bare-url'
import fsx from 'fs-native-extensions'
import { p2pgitBackend, openRepo } from 'mycelium-git'
import { unpack, STEPS, RUNTIME } from '../index.js'

const PKG = 'testorg/stand-in'
const ADDONS = {
  a9a1e6cc18a73480d98f2de93f651b57c91730bb9dc20d1074d62efc3318cf5c: 'addon one\n',
  '4e03978648b4c9c8c6ac65df665b326d80193eb825155d4730af9ab47dd2fd90': 'addon two\n'
}
const fixture = name => pathToFileURL(new URL(`./fixtures/${name}.js`, import.meta.url).pathname).href
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// A stand-in runtime's bundle: its main imports a fixture, or dies at once.
function runtimeBundle (main) {
  const b = new Bundle()
  b.write('/main.mjs', Buffer.from(main === 'dies' ? 'Bare.exitCode = 3\n' : `await import(${JSON.stringify(fixture(main))})\n`), { main: true })
  return b.toBuffer()
}
// The stand-in package's bundle: its list (its mrepo/packages/.layer.json),
// and the files of its own layers.
function ownBundle (list, layers = {}) {
  const b = new Bundle()
  b.write('/main.mjs', Buffer.from('Bare.exitCode = 0\n'), { main: true })
  b.write('/mrepo/packages/.layer.json', Buffer.from(JSON.stringify({ mode: 'replicated', description: 'The packages.', packages: list }, null, 2) + '\n'))
  for (const [p, text] of Object.entries(layers)) b.write(`/mrepo/${p}`, Buffer.from(text))
  return b.toBuffer()
}

// A work folder, its sources: the stand-in and the stand-in runtime, their
// manifests, both addons. -> { work, dir, from }
function workWith ({ runtime = 'runtime', list = [RUNTIME, PKG], layers = {} } = {}) {
  const work = mkdtempSync(join(os.tmpdir(), 'unpack-'))
  const sources = join(work, 'sources')
  mkdirSync(join(sources, 'addons'), { recursive: true })
  for (const [sha, text] of Object.entries(ADDONS)) writeFileSync(join(sources, 'addons', sha), text)
  const bundles = { [RUNTIME]: runtimeBundle(runtime), [PKG]: ownBundle(list, layers) }
  for (const [p, bytes] of Object.entries(bundles)) {
    const [org] = p.split('/')
    mkdirSync(join(sources, org), { recursive: true })
    writeFileSync(join(sources, `${p}.bundle`), bytes)
    writeFileSync(join(sources, org, 'manifest.json'), JSON.stringify({ packages: { [p]: { file: `${p}.bundle`, entries: p === PKG ? ['deploy'] : ['run'], addons: Object.keys(ADDONS) } } }, null, 2) + '\n')
  }
  const dir = join(work, 'mrepos', 'boot', 'os-1')
  mkdirSync(dir, { recursive: true })
  return { work, dir, from: join(sources, `${PKG}.bundle`) }
}

// The unpacking: its exit code, its lines.
async function unpacked ({ dir, from, ready }) {
  const out = []
  const err = []
  const code = await unpack({ pkg: PKG, dir, from, bare: os.execPath(), print: l => out.push(l), printError: l => err.push(l), ready })
  return { code, out, err }
}

// The records committed on runtime/done, oldest first; those in its folder.
async function committed (dir) {
  const repo = openRepo(p2pgitBackend(join(dir, '.git'), { fs }))
  const out = []
  for (const [p] of (await repo.select('/runtime/done/*/*/*')).sort()) out.push(JSON.parse((await repo.read(p)).toString()))
  return out
}
function inFolder (dir) {
  const out = []
  const walk = d => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (/^\d{13}\.json$/.test(n)) out.push(JSON.parse(readFileSync(p, 'utf8')))
    }
  }
  if (existsSync(join(dir, 'runtime', 'done'))) walk(join(dir, 'runtime', 'done'))
  return out
}
const commands = records => records.map(r => r.value.command)
const branches = async dir => (await p2pgitBackend(join(dir, '.git'), { fs }).listBranches()).map(([b]) => b)

// The lock: held, tried and given back; the runtime stopped by it.
function held (dir) {
  const file = join(dir, 'runtime.lock')
  if (!existsSync(file)) return false
  const fd = openSync(file, 'r+')
  try { if (!fsx.tryLock(fd)) return true; fsx.unlock(fd); return false } finally { closeSync(fd) }
}
// A process there and not ended (a zombie, ended).
function alive (pid) {
  // catch: no such process
  try { os.kill(pid, 0) } catch { return false }
  // catch: gone meanwhile (Linux: its state there)
  try { return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '')[0] !== 'Z' } catch { return false }
}
async function stopped (dir) {
  if (!held(dir)) return
  const pid = Number(readFileSync(join(dir, 'runtime.lock'), 'utf8').trim())
  // catch: gone meanwhile
  try { os.kill(pid, 'SIGTERM') } catch {}
  for (let i = 0; i < 100 && held(dir); i++) await sleep(100)
  // catch: gone meanwhile
  if (held(dir)) { try { os.kill(pid, 'SIGKILL') } catch {}; for (let i = 0; i < 50 && held(dir); i++) await sleep(100) }
}

test('a stand-in list unpacked: the plane made, the list placed, nothing laid, the folders committed, its runtime started last; each step a line and a record, complete; exit 0', { timeout: 60000 }, async (t) => {
  const { work, dir, from } = workWith()
  try {
    const r = await unpacked({ dir, from })
    t.is(r.code, 0, 'exit 0')
    t.alike(r.err, [], 'nothing on standard error')
    t.is(r.out.length, STEPS.length, 'a line a step')
    t.is(r.out[0], 'Made the runtime plane: runtime/inbox and runtime/done, each its folder and its .layer.json.', 'unpack/plane')
    t.is(r.out[1], `Placed ${RUNTIME}, ${PKG}, 2 bundles, 2 addons. 4 linked, 0 copied, 0 there already, kept.`, 'unpack/place')
    t.is(r.out[2], `Laid nothing: ${PKG}'s mrepo/ holds its list alone, which is not a layer.`, 'unpack/lay: nothing laid, said')
    t.is(r.out[3], `Committed ${join(dir, '.git')}, made: 2 of 2 layers changed (runtime/done, runtime/inbox).`, 'unpack/commit')
    t.ok(/^Started its runtime, pid \d+, from haiccing\/base-runtime-minimal: ready, its runtime\/start committed\.$/.test(r.out[4]), `unpack/start: ${r.out[4]}`)
    // the layout
    for (const l of ['runtime/inbox', 'runtime/done']) t.is(JSON.parse(readFileSync(join(dir, l, '.layer.json'), 'utf8')).mode, 'non-atomic', `${l}: its folder, its .layer.json, non-atomic`)
    const sources = join(work, 'sources')
    t.is(statSync(join(dir, 'packages', `${RUNTIME}.bundle`)).ino, statSync(join(sources, `${RUNTIME}.bundle`)).ino, 'the runtime\'s bundle placed: a hard link to the sources')
    for (const sha of Object.keys(ADDONS)) t.is(statSync(join(dir, 'packages', 'addons', sha)).ino, statSync(join(sources, 'addons', sha)).ino, `the addon ${sha.slice(0, 8)} placed once, hard linked`)
    t.alike(await branches(dir), ['runtime/done', 'runtime/inbox'], 'its repository: a branch a layer')
    t.ok(held(dir), 'its runtime running: its lock held')
    // the records: the four before it and runtime/start committed; unpack/start in the folder, written after readiness
    const before = await committed(dir)
    t.alike(commands(before), ['unpack/plane', 'unpack/place', 'unpack/lay', 'unpack/commit', 'runtime/start'], 'committed on runtime/done: the steps to the commit, then runtime/start')
    t.alike(commands(inFolder(dir)), [...commands(before), 'unpack/start'], 'in its folder too, unpack/start last')
    const place = before[1]
    t.alike(Object.keys(place), ['topic', 'key', 'offset', 'timestamp', 'headers', 'value'], 'a record: complete')
    t.alike([place.topic, place.key, place.headers.valueType], ['/runtime/done', null, 'haiccing/base-request-read-only/request'], 'its topic, no key, its value\'s type')
    t.alike(place.value.form, { protocol: 'unpack', action: 'place', uri: ['main', '.'], args: [], flags: {} }, 'its form: unpack/place, at the deployment')
    t.alike([place.value.processing.log[0].level, place.value.processing.log[0].event, place.value.processing.log[0].line], ['info', 'unpack.place', r.out[1]], 'its log: the step\'s line')
    t.ok(Number.isInteger(place.value.processing.metrics.ms), 'its metrics: ms')
    t.alike(place.value.returned, { status: 'done', message: r.out[1] }, 'returned: done, its line')
    t.ok(before.every((x, i) => i === 0 || x.offset > before[i - 1].offset), 'offsets only grow, the stream\'s')
    // stopped: unpack/start committed with runtime/stop
    await stopped(dir)
    t.alike(commands(await committed(dir)), [...commands(before), 'unpack/start', 'runtime/stop'], 'stopped: unpack/start committed, with runtime/stop')
  } finally {
    await stopped(dir)
    rmSync(work, { recursive: true, force: true })
  }
})

test('again, its runtime running: Deployed already, nothing changed, no record', { timeout: 60000 }, async (t) => {
  const { work, dir, from } = workWith()
  try {
    t.is((await unpacked({ dir, from })).code, 0, 'unpacked')
    const records = inFolder(dir).length
    const r = await unpacked({ dir, from })
    t.is(r.code, 0, 'again: exit 0')
    t.alike(r.out, ['Deployed already: its runtime running.'], 'said so, nothing else')
    t.alike(r.err, [], 'nothing on standard error')
    t.is(inFolder(dir).length, records, 'no record')
  } finally {
    await stopped(dir)
    rmSync(work, { recursive: true, force: true })
  }
})

test('again, its runtime stopped: each step run again, what is there kept, its runtime started again, ready by a runtime/start after this deploy\'s commit', { timeout: 60000 }, async (t) => {
  const { work, dir, from } = workWith()
  try {
    t.is((await unpacked({ dir, from })).code, 0, 'unpacked')
    await stopped(dir)
    const first = commands(await committed(dir))
    const r = await unpacked({ dir, from })
    t.is(r.code, 0, 'again: exit 0')
    t.is(r.out[0], 'The runtime plane: runtime/inbox and runtime/done there, kept.', 'the plane: kept')
    t.ok(r.out[1].endsWith('0 linked, 0 copied, 4 there already, kept.'), 'placed: kept')
    t.is(r.out[3], `Committed ${join(dir, '.git')}: 1 of 2 layers changed (runtime/done).`, 'committed: the done folder\'s new records')
    t.ok(r.out[4].startsWith('Started its runtime'), 'its runtime started again')
    const all = await committed(dir)
    t.alike(commands(all), [...first, 'unpack/plane', 'unpack/place', 'unpack/lay', 'unpack/commit', 'runtime/start'], 'the steps again, then a new runtime/start')
    t.ok(all.at(-1).offset > all.at(-2).offset, 'its runtime/start after this deploy\'s commit')
  } finally {
    await stopped(dir)
    rmSync(work, { recursive: true, force: true })
  }
})

test('a package\'s own layer: laid as a folder, committed as its branch', { timeout: 60000 }, async (t) => {
  const { work, dir, from } = workWith({ layers: { 'main/.layer.json': '{"mode":"atomic","description":"Its data."}\n', 'main/notes/a.json': '{"a":1}\n', 'main/README.md': '# not laid\n' } })
  try {
    const r = await unpacked({ dir, from })
    t.is(r.code, 0, 'exit 0')
    t.is(r.out[2], `Laid main from ${PKG}: 2 files written, the others there already.`, 'unpack/lay: main')
    t.is(readFileSync(join(dir, 'main', 'notes', 'a.json'), 'utf8'), '{"a":1}\n', 'its file in its folder')
    t.absent(existsSync(join(dir, 'main', 'README.md')), 'a README: not laid')
    t.alike(await branches(dir), ['main', 'runtime/done', 'runtime/inbox'], 'committed as its branch')
    const repo = openRepo(p2pgitBackend(join(dir, '.git'), { fs }))
    t.is((await repo.read('/main/notes/a.json')).toString(), '{"a":1}\n', 'its file, committed')
  } finally {
    await stopped(dir)
    rmSync(work, { recursive: true, force: true })
  }
})

test('a list without haiccing/base-runtime-minimal: failed at unpack/start, its record failed, its why last on stderr, exit 1', { timeout: 60000 }, async (t) => {
  const { work, dir, from } = workWith({ list: [PKG] })
  try {
    const r = await unpacked({ dir, from })
    t.is(r.code, 1, 'exit 1')
    t.alike(r.err, [`Failed at unpack/start: its list has no ${RUNTIME}: no runtime to start`], 'its why, last on stderr')
    const last = inFolder(dir).at(-1)
    t.alike([last.value.command, last.value.returned.status, last.value.processing.log[0].level], ['unpack/start', 'failed', 'error'], 'its record: unpack/start, failed')
    t.absent(held(dir), 'nothing running')
  } finally {
    await stopped(dir)
    rmSync(work, { recursive: true, force: true })
  }
})

test('a runtime that dies at once: failed at unpack/start in under the bound, saying nothing; one that fails saying why: its why from its record', { timeout: 60000 }, async (t) => {
  for (const [runtime, said] of [['dies', 'saying nothing'], ['fails', 'saying: Failed at runtime/start: a stand-in that cannot start.']]) {
    const { work, dir, from } = workWith({ runtime })
    try {
      const began = Date.now()
      const r = await unpacked({ dir, from })
      t.is(r.code, 1, `${runtime}: exit 1`)
      t.ok(Date.now() - began < 20000, `${runtime}: failed in under the bound (${Date.now() - began} ms)`)
      t.ok(/^Failed at unpack\/start: its runtime ended before it was ready, pid \d+, /.test(r.err.at(-1)) && r.err.at(-1).endsWith(said), `${runtime}: ${r.err.at(-1)}`)
      const last = inFolder(dir).at(-1)
      t.alike([last.value.command, last.value.returned.status], ['unpack/start', 'failed'], `${runtime}: its record, failed`)
      t.absent(held(dir), `${runtime}: nothing running`)
    } finally {
      await stopped(dir)
      rmSync(work, { recursive: true, force: true })
    }
  }
})

test('a runtime that takes its lock and never commits: failed at unpack/start in about the bound given, saying nothing; the runtime left running stopped', { timeout: 60000 }, async (t) => {
  const { work, dir, from } = workWith({ runtime: 'holds' })
  try {
    const began = Date.now()
    const r = await unpacked({ dir, from, ready: 3000 })
    const ms = Date.now() - began
    t.is(r.code, 1, 'exit 1')
    t.ok(ms >= 3000 && ms < 10000, `failed in about the bound, 3 s (${ms} ms)`)
    const why = r.err.at(-1) ?? ''
    t.ok(/^Failed at unpack\/start: its runtime not ready in 3 s, pid \d+: stopped, saying nothing$/.test(why), `its why: ${why}`)
    const last = inFolder(dir).at(-1)
    t.alike([last.value.command, last.value.returned.status, last.value.returned.message], ['unpack/start', 'failed', why], 'its record: unpack/start, failed, its why')
    t.absent(held(dir), 'its lock free')
    const pid = Number(why.match(/pid (\d+)/)?.[1])
    t.absent(alive(pid), `the runtime, pid ${pid}: stopped`)
  } finally {
    await stopped(dir)
    rmSync(work, { recursive: true, force: true })
  }
})

test('a package of the list not in the sources, or no work folder: failed at unpack/place, recorded, nothing started', { timeout: 60000 }, async (t) => {
  const { work, dir, from } = workWith({ list: [RUNTIME, 'testorg/nosuch', PKG] })
  try {
    const r = await unpacked({ dir, from })
    t.is(r.code, 1, 'exit 1')
    t.ok(r.err.at(-1).startsWith('Failed at unpack/place: testorg/nosuch not in '), `its why: ${r.err.at(-1)}`)
    t.alike(inFolder(dir).map(x => [x.value.command, x.value.returned.status]), [['unpack/plane', 'done'], ['unpack/place', 'failed']], 'the plane, then the place failed: recorded')
    t.absent(existsSync(join(dir, '.git')), 'nothing committed')
    t.absent(held(dir), 'nothing started')
    const away = mkdtempSync(join(os.tmpdir(), 'unpack-away-'))
    try {
      const s = await unpacked({ dir: away, from })
      t.is(s.code, 1, 'no mrepos above the folder: exit 1')
      t.is(s.err.at(-1), `Failed at unpack/place: no mrepos folder above ${away}: its work folder not found`, 'said why')
    } finally { rmSync(away, { recursive: true, force: true }) }
  } finally {
    await stopped(dir)
    rmSync(work, { recursive: true, force: true })
  }
})
