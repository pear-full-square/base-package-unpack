// A stand-in runtime, run from a stand-in bundle: bare <bundle> <dir>. It
// takes the lock, its pid in it; writes a real record, runtime/start
// (base-request-read-only's), and commits what came after the branch's
// last (mycelium-git); held until SIGTERM or SIGINT, then runtime/stop,
// committed, the lock released.
import fs, { openSync, closeSync, writeFileSync, readFileSync } from 'bare-fs'
import { join } from 'bare-path'
import os from 'bare-os'
import Signal from 'bare-signals'
import fsx from 'fs-native-extensions'
import { p2pgitBackend, openRepo, writer } from 'mycelium-git'
import { stream, placeOf, isOffset } from 'mycelium-topic-folder'
import { json } from 'mycelium-value'
import { requestRecord } from 'base-request-read-only'

const dir = Bare.argv[2]
const author = { name: 'stand-in', email: 'stand-in@localhost' }
const fd = openSync(join(dir, 'runtime.lock'), 'a+')
if (!fsx.tryLock(fd)) Bare.exit(1)
writeFileSync(join(dir, 'runtime.lock'), `${os.pid()}\n`)
const done = stream(join(dir, 'runtime', 'done'), json)
const record = (command, message) => done.create(offset => requestRecord({ command, offset, status: 'done', message }))
async function checkpoint () {
  const backend = p2pgitBackend(join(dir, '.git'), { fs })
  const names = (await openRepo(backend).select('/runtime/done/*/*/*')).map(([p]) => p.slice(p.lastIndexOf('/') + 1, -5)).filter(isOffset)
  const fresh = done.list({ after: names.length ? Math.max(...names.map(Number)) : null, ascending: true })
  if (!fresh.length) return
  const c = await writer(backend).change('runtime/done')
  for (const o of fresh) await c.put(`/${placeOf(o)}.json`, readFileSync(done.fileOf(o)))
  await c.commit('runtime/done: a checkpoint\n', { author, time: Date.now() })
}
const signals = ['SIGTERM', 'SIGINT'].map(n => new Signal(n))
const stopped = new Promise(resolve => { for (const s of signals) s.on('signal', resolve).start() })
record('runtime/start', `Started, pid ${os.pid()}.`)
await checkpoint()
await stopped
record('runtime/stop', 'Stopped.')
await checkpoint()
await Promise.all(signals.map(s => s.close()))
closeSync(fd)
