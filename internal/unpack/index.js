// unpack: a package unpacking itself into a deployment, by folder
// operations, before its runtime: the runtime plane made, its list's
// packages placed, its own layers laid, the folders committed, the runtime
// started last; every step a command, its record in the runtime plane's
// done (README.md beside it).
import fs, { existsSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, linkSync, copyFileSync, openSync, closeSync } from 'bare-fs'
import { join, dirname, basename } from 'bare-path'
import os from 'bare-os'
import hrtime from 'bare-hrtime'
import { spawnSync } from 'bare-subprocess'
import Bundle from 'bare-bundle'
import fsx from 'fs-native-extensions'
import { p2pgitBackend, openRepo, writer } from 'mycelium-git'
import { stream, isOffset } from 'mycelium-topic-folder'
import { json } from 'mycelium-value'
import { requestRecord } from 'base-request-read-only'

// The steps, in order, each a command.
export const STEPS = ['unpack/plane', 'unpack/place', 'unpack/lay', 'unpack/commit', 'unpack/start']
// The runtime package, by its name in a list: started last, from its placed bundle.
export const RUNTIME = 'haiccing/base-runtime-minimal'
// The runtime's lock in the deployment's folder: running means it is held.
const LOCK = 'runtime.lock'
// The runtime plane: its layers, each a folder and a branch, internal
// structure (not in a package's mrepo/).
const PLANE = {
  'runtime/inbox': 'The runtime plane\'s inbox: what the runtime is asked, a record a file by its offset.',
  'runtime/done': 'The runtime plane\'s done: the deploy\'s steps and the runtime\'s own records, a command each, a record a file by its offset, in buckets.'
}
const DONE = 'runtime/done'
const CONFIG = '.layer.json'
// The list: a package's mrepo/packages/.layer.json, not a layer.
const LIST = 'packages'
const AUTHOR = { name: 'base-package-unpack', email: 'base-package-unpack@localhost' }
// How long, in ms: its runtime waited for, ready (unpack's ready, by
// default) and stopped; its lock's file read again for a live pid.
const READY = 30000
const STOPPED = 10000
const NAMED = 2000

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// The lock held: tried, and given back at once.
function held (file) {
  if (!existsSync(file)) return false
  const fd = openSync(file, 'r+')
  try {
    if (!fsx.tryLock(fd)) return true
    fsx.unlock(fd)
    return false
  } finally { closeSync(fd) }
}
// A process there and not ended (a zombie, its end not collected, ended).
function alive (pid) {
  // catch: no such process: not alive
  try { os.kill(pid, 0) } catch { return false }
  if (!existsSync('/proc/self/stat')) return true
  // catch: gone meanwhile: not alive
  try { return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '')[0] !== 'Z' } catch { return false }
}
const signal = (pid, name) => {
  // catch: ended meanwhile: nothing to signal
  try { os.kill(pid, name) } catch {}
}
// The pid a lock's file names: 0 when none.
function pidIn (file) {
  // catch: the file gone meanwhile: none
  try { return Number(readFileSync(file, 'utf8').trim()) || 0 } catch { return 0 }
}
// The pid to stop: the one its lock's file names while the lock is held,
// alive; none, or one not alive (an earlier runtime's, its own not yet
// written), read again, at most NAMED ms; else the one started.
async function named (file, started) {
  for (const end = Date.now() + NAMED; held(file);) {
    const pid = pidIn(file)
    if (Number.isInteger(pid) && pid > 0 && alive(pid)) return pid
    if (Date.now() >= end) break
    await sleep(100)
  }
  return started
}
// A runtime left running stopped: SIGTERM to the pid its lock names (else
// the one started), until its lock is free and it is gone; then SIGKILL.
async function stopIt (dir, started) {
  const file = join(dir, LOCK)
  const pid = await named(file, started)
  signal(pid, 'SIGTERM')
  for (const end = Date.now() + STOPPED; Date.now() < end && (held(file) || alive(pid));) await sleep(100)
  if (held(file) || alive(pid)) signal(pid, 'SIGKILL')
}

// The work folder: the folder above the nearest mrepos strictly above dir.
function workOf (dir) {
  for (let at = dirname(dir); at !== dirname(at); at = dirname(at)) if (basename(at) === 'mrepos') return dirname(at)
  throw new Error(`no mrepos folder above ${dir}: its work folder not found`)
}

// A package's own mrepo/, from its bundle or its folder: { path: bytes }.
function structureOf (from) {
  const out = {}
  if (statSync(from).isDirectory()) {
    const walk = rel => {
      for (const n of readdirSync(join(from, 'mrepo', rel)).sort()) {
        const p = rel ? `${rel}/${n}` : n
        if (statSync(join(from, 'mrepo', p)).isDirectory()) walk(p)
        else out[p] = readFileSync(join(from, 'mrepo', p))
      }
    }
    if (existsSync(join(from, 'mrepo'))) walk('')
    return out
  }
  const bundle = Bundle.from(readFileSync(from))
  for (const key of Object.keys(bundle.files)) if (key.startsWith('/mrepo/')) out[key.slice('/mrepo/'.length)] = bundle.read(key)
  return out
}

// A file put in place: there, kept; else hard linked, copied where a link
// is refused. -> how: linked, copied, kept
function put (from, to) {
  if (existsSync(to)) return 'kept'
  mkdirSync(dirname(to), { recursive: true })
  // catch: no hard link to be had there (another device, a filesystem without them): copied instead
  try { linkSync(from, to); return 'linked' } catch { copyFileSync(from, to); return 'copied' }
}

// The layer folders of a deployment: each folder holding a .layer.json,
// by its path, not inside .git or packages/.
function layersOf (dir, rel = '') {
  if (rel && existsSync(join(dir, rel, CONFIG))) return [rel]
  return readdirSync(join(dir, rel)).sort()
    .filter(n => !(rel === '' && (n === '.git' || n === LIST)) && statSync(join(dir, rel, n)).isDirectory())
    .flatMap(n => layersOf(dir, rel ? `${rel}/${n}` : n))
}

// A folder as a tree, its files as they are: .lock and *.part left out.
// -> its oid, null when nothing is in it
async function treeOf (backend, folder) {
  const entries = []
  for (const n of readdirSync(folder)) {
    if (n === '.lock' || n.endsWith('.part')) continue
    const p = join(folder, n)
    if (statSync(p).isDirectory()) {
      const oid = await treeOf(backend, p)
      if (oid) entries.push({ name: n, mode: '040000', type: 'tree', oid })
    } else entries.push({ name: n, mode: '100644', type: 'blob', oid: await backend.writeBlob(readFileSync(p)) })
  }
  return entries.length ? backend.writeTree(entries) : null
}

// The records of runtime/done committed after an offset: [record...], read
// from the branch (an earlier run's do not count), at the depth of the done
// folder's buckets (a stream's, as the runtime's checkpoint reads them).
async function committedAfter (dir, done, after) {
  const repo = openRepo(p2pgitBackend(join(dir, '.git'), { fs }))
  const depth = done.buckets.map(() => '*').join('/')
  const out = []
  for (const [p] of await repo.select(`/${DONE}/${depth}/*`)) {
    const name = p.slice(p.lastIndexOf('/') + 1).replace(/\.json$/, '')
    if (isOffset(name) && Number(name) > after) out.push(JSON.parse((await repo.read(p)).toString()))
  }
  return out
}

// A package unpacking itself into its deployment, dir. -> its exit code: 0
// deployed (or deployed already, its runtime running), 1 failed.
//   pkg          the package unpacking itself, <org>/<package>
//   dir          the deployment's folder, absolute
//   from         its bundle, or its folder: its list and its layers read there
//   bare         the Bare the runtime is started with
//   print        a line of standard output: a step done
//   printError   a line of standard error: a failure, its why last
//   ready        how long its runtime is waited for, in ms (30 s)
export async function unpack ({ pkg, dir, from, bare, print, printError, ready = READY }) {
  // deployed already: its runtime running (its lock held): nothing changed
  if (held(join(dir, LOCK))) {
    print('Deployed already: its runtime running.')
    return 0
  }
  let done = null
  let list = null
  // a step: its work, then its record in the done folder (once there is
  // one), its line printed; a failure recorded so, said last on stderr.
  // -> the step's record's offset
  const step = async (command, fn) => {
    // time: the step's duration, by the monotonic clock
    const began = hrtime.bigint()
    let status = 'done'
    let message
    try { message = await fn() } catch (err) { status = 'failed'; message = `Failed at ${command}: ${err.message}` }
    const ms = Number((hrtime.bigint() - began) / 1000000n)
    const offset = done
      ? done.create(o => requestRecord({ command, offset: o, status, message, ms, log: [{ time: new Date().toISOString(), level: status === 'done' ? 'info' : 'error', event: command.replace('/', '.'), line: message }] }))
      : null
    if (status === 'failed') throw Object.assign(new Error(message), { said: true })
    print(message)
    return offset
  }
  try {
    await step('unpack/plane', () => {
      const made = []
      for (const [layer, description] of Object.entries(PLANE)) {
        const config = join(dir, layer, CONFIG)
        if (existsSync(config)) continue
        mkdirSync(join(dir, layer), { recursive: true })
        writeFileSync(config, JSON.stringify({ mode: 'non-atomic', description }, null, 2) + '\n')
        made.push(layer)
      }
      done = stream(join(dir, DONE), json)
      const names = Object.keys(PLANE).join(' and ')
      return made.length ? `Made the runtime plane: ${names}, each its folder and its ${CONFIG}.` : `The runtime plane: ${names} there, kept.`
    })
    await step('unpack/place', () => {
      const work = workOf(dir)
      const own = structureOf(from)[`${LIST}/${CONFIG}`]
      if (!own) throw new Error(`${pkg} lists no packages (mrepo/${LIST}/${CONFIG})`)
      list = JSON.parse(own.toString()).packages ?? []
      const sources = join(work, 'sources')
      const how = { linked: 0, copied: 0, kept: 0 }
      const addons = new Set()
      for (const p of list) {
        const [org] = p.split('/')
        const manifest = join(sources, org, 'manifest.json')
        const entry = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).packages?.[p] : null
        if (!entry) throw new Error(`${p} not in ${sources}/: not in ${org}/manifest.json`)
        if (!existsSync(join(sources, entry.file))) throw new Error(`${p} not in ${sources}/: its bundle ${entry.file} is not there`)
        how[put(join(sources, entry.file), join(dir, LIST, `${p}.bundle`))]++
        for (const sha of entry.addons ?? []) {
          if (addons.has(sha)) continue
          addons.add(sha)
          how[put(join(sources, 'addons', sha), join(dir, LIST, 'addons', sha))]++
        }
      }
      return `Placed ${list.join(', ')}, ${list.length} bundle${list.length === 1 ? '' : 's'}, ${addons.size} addons. ${how.linked} linked, ${how.copied} copied, ${how.kept} there already, kept.`
    })
    await step('unpack/lay', () => {
      const files = Object.entries(structureOf(from)).filter(([p]) => !p.endsWith('README.md'))
      const layers = [...new Set(files.filter(([p]) => p.endsWith(`/${CONFIG}`)).map(([p]) => p.slice(0, -CONFIG.length - 1)))].filter(l => l !== LIST).sort()
      if (!layers.length) return `Laid nothing: ${pkg}'s mrepo/ holds its list alone, which is not a layer.`
      let written = 0
      for (const [p, bytes] of files) {
        if (!layers.some(l => p.startsWith(`${l}/`))) continue
        const to = join(dir, p)
        if (existsSync(to) && readFileSync(to).equals(Buffer.from(bytes))) continue
        mkdirSync(dirname(to), { recursive: true })
        writeFileSync(to, bytes)
        written++
      }
      return `Laid ${layers.join(', ')} from ${pkg}: ${written} files written, the others there already.`
    })
    let committed = null
    committed = await step('unpack/commit', async () => {
      const gitdir = join(dir, '.git')
      const backend = p2pgitBackend(gitdir, { fs })
      const made = !existsSync(gitdir)
      if (made) {
        mkdirSync(gitdir, { recursive: true })
        await backend.init()
      }
      const w = writer(backend)
      const changed = []
      const layers = layersOf(dir)
      for (const layer of layers) {
        const at = { author: AUTHOR, time: Date.now() }
        let head = Object.fromEntries(await backend.listBranches())[layer]
        if (!head) head = await w.createLayer(layer, `Create ${layer}\n`, at)
        const tree = await treeOf(backend, join(dir, layer)) ?? await backend.writeTree([])
        if (tree === (await backend.readCommit(head)).tree) continue
        await w.commitTree(layer, tree, `Unpacked: ${layer}\n`, at)
        changed.push(layer)
      }
      return `Committed ${gitdir}${made ? ', made' : ''}: ${changed.length} of ${layers.length} layers changed${changed.length ? ` (${changed.join(', ')})` : ''}.`
    })
    await step('unpack/start', async () => {
      if (!list.includes(RUNTIME)) throw new Error(`its list has no ${RUNTIME}: no runtime to start`)
      const bundle = join(dir, LIST, `${RUNTIME}.bundle`)
      // Started by the shell, in the background (its own session where
      // setsid is there), its streams not the deploy's, the shell ending at
      // once and printing its pid: the runtime is not this process's child.
      const r = spawnSync('sh', ['-c', 'if command -v setsid >/dev/null 2>&1; then setsid "$@" </dev/null >/dev/null 2>&1 & else "$@" </dev/null >/dev/null 2>&1 & fi; echo $!', 'sh', bare, bundle, dir], { stdio: ['ignore', 'pipe', 'ignore'] })
      const pid = Number(r.stdout?.toString().trim())
      if (r.status !== 0 || !pid) throw new Error(`its runtime not started: ${bare} ${bundle} ${dir}`)
      // ready: a runtime/start committed after this deploy's commit, read
      // from the branch; its pid gone first, or the bound passed: failed
      for (const end = Date.now() + ready; ;) {
        // catch: the branch read while the runtime writes it: read again
        const records = await committedAfter(dir, done, committed).catch(() => [])
        if (records.some(x => x.value?.command === 'runtime/start' && x.value?.returned?.status === 'done')) break
        const gone = !alive(pid)
        if (gone || Date.now() >= end) {
          if (!gone) await stopIt(dir, pid)
          // its own why: its last failed record in the folder, after this deploy's commit
          const failed = done.list({ after: committed }).map(o => done.read(o)).find(x => x.value?.returned?.status === 'failed')
          const said = failed ? `, saying: ${failed.value.returned.message}` : ', saying nothing'
          throw new Error(gone ? `its runtime ended before it was ready, pid ${pid}${said}` : `its runtime not ready in ${ready / 1000} s, pid ${pid}: stopped${said}`)
        }
        await sleep(100)
      }
      return `Started its runtime, pid ${pid}, from ${RUNTIME}: ready, its runtime/start committed.`
    })
    return 0
  } catch (err) {
    printError(err.said ? err.message : `Failed: ${err.message}`)
    return 1
  }
}
