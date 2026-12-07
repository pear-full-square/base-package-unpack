// A stand-in runtime that is never ready: run from a stand-in bundle, bare
// <bundle> <dir>. It takes the lock, its pid in it, and commits nothing;
// held until SIGTERM or SIGINT, then the lock released.
import { openSync, closeSync, writeFileSync } from 'bare-fs'
import { join } from 'bare-path'
import os from 'bare-os'
import Signal from 'bare-signals'
import fsx from 'fs-native-extensions'

const dir = Bare.argv[2]
const fd = openSync(join(dir, 'runtime.lock'), 'a+')
if (!fsx.tryLock(fd)) Bare.exit(1)
writeFileSync(join(dir, 'runtime.lock'), `${os.pid()}\n`)
const signals = ['SIGTERM', 'SIGINT'].map(n => new Signal(n))
await new Promise(resolve => { for (const s of signals) s.on('signal', resolve).start() })
await Promise.all(signals.map(s => s.close()))
closeSync(fd)
