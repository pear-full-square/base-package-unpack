// A stand-in runtime that fails, saying why: run from a stand-in bundle,
// bare <bundle> <dir>; it takes the lock, writes its failed record,
// runtime/start, into the done folder, and exits 1 (nothing committed).
import { openSync, writeFileSync } from 'bare-fs'
import { join } from 'bare-path'
import os from 'bare-os'
import fsx from 'fs-native-extensions'
import { stream } from 'mycelium-topic-folder'
import { json } from 'mycelium-value'
import { requestRecord } from 'base-request-read-only'

const dir = Bare.argv[2]
const fd = openSync(join(dir, 'runtime.lock'), 'a+')
fsx.tryLock(fd)
writeFileSync(join(dir, 'runtime.lock'), `${os.pid()}\n`)
stream(join(dir, 'runtime', 'done'), json).create(offset => requestRecord({ command: 'runtime/start', offset, status: 'failed', message: 'Failed at runtime/start: a stand-in that cannot start.' }))
Bare.exitCode = 1
