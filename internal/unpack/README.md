# unpack

A package unpacking itself: the runtime plane, its list placed, its layers laid, folders committed, its runtime last.

A package's `deploy.js` calls it, naming the package (the `/deploy`
entry: `bare <bundle> /deploy <dir>`, `base-docs-package`). Deploy is
build: every step is done before the runtime runs, and the runtime is
started last, on a complete folder. Each step is a command, its record in
the runtime plane's done, a line printed as it completes.

## Signature

`unpack({ pkg, dir, from, bare, print, printError, ready })`

- `pkg`: the package unpacking itself, `<org>/<package>`.
- `dir`: the deployment's folder, absolute, `<work>/mrepos/<unique URI>/`.
- `from`: its bundle, or its folder: its list and its layers read there.
- `bare`: the Bare its runtime is started with.
- `print`, `printError`: a line of standard output, of standard error.
- `ready`: how long its runtime is waited for, in ms; 30 s by default.

## Returns

The exit code: `0` deployed, its runtime ready; `0` too, deployed
already, its runtime running (`Deployed already: its runtime running.`,
nothing changed, no record); `1` failed.

## Errors

None thrown: a failure is the step's record, `failed`, its why the last
line on standard error, `Failed at <step>: <why>`, and returns `1`. A
failure before `unpack/plane` is said on standard error only.

## The steps

In order (`STEPS`), each a command, a record (`base-request-read-only`'s,
`/runtime/done`, its offset the stream's), a line:

1. `unpack/plane`: the runtime plane's folders, `runtime/inbox/` and
   `runtime/done/`, each with its `.layer.json` (`mode` `non-atomic`, a
   `description`); kept if there. Internal structure, hardcoded.
2. `unpack/place`: the list (`mrepo/packages/.layer.json`, `packages`,
   read from `from`), each package's bundle and its addons placed in
   `<dir>/packages/` from `<work>/sources/`, hard linked (copied where a
   link is refused), kept if there. `<work>`: the folder above the
   nearest `mrepos` strictly above `<dir>`, found by position.
3. `unpack/lay`: the package's own `mrepo/` layers (each folder with a
   `.layer.json`, but its list, `packages`, which is not a layer), from
   `from`, laid as folders, its READMEs left out; none: nothing laid,
   said.
4. `unpack/commit`: the repository made from the folders: p2p-git in
   `<dir>/.git`, made when not there; each layer folder its branch (made
   when not there), one commit a layer whose files changed, its tree the
   folder's files as on disk, `.lock` and `*.part` left out
   (`commitTree`); the records so far committed with `runtime/done`.
5. `unpack/start`: the runtime started, detached (through `sh`, `setsid`
   where there, its streams not the deploy's; the shell prints its pid),
   from the placed bundle of `haiccing/base-runtime-minimal`, the list's
   by that name (`RUNTIME`; a list without it fails here): `bare
   <bundle> <dir>`. Ready when a `runtime/start` record whose offset is
   after this deploy's `unpack/commit` record is committed on the
   `runtime/done` branch, read from the branch at the depth of the done
   folder's buckets (the stream's, as the runtime's checkpoint writes
   them); bounded, `ready`, 30 s by default. Its pid gone first, or the
   bound passed: failed, why said (the runtime's own, from its last
   `failed` record in the folder), a runtime left running stopped
   (SIGTERM, then SIGKILL, to the live pid its lock's file names, read
   again for at most 2 s while it names none or one not alive, else the
   pid started). This step's own record is written after readiness;
   the runtime's next checkpoint commits it (at the latest its
   `runtime/stop`), or the next deploy's `unpack/commit`.

## Design

- **Running means its lock held**: `<dir>/runtime.lock`, tried and given
  back (`fs-native-extensions`); a pid alone is never trusted. Its few
  lines kept here, the runtime's module not imported.
- **Deploying again**: its runtime running, nothing done; not running (a
  machine restarted), every step again, each idempotent, its runtime
  started.
- **What it may use**: `mycelium-git`, `mycelium-topic-folder`,
  `mycelium-value`, `fs-native-extensions`, `bare-bundle`,
  `base-request-read-only` and Bare's own; none of the `mrepo-base-*`
  modules.

## Also exported

- `STEPS`: the steps, in order.
- `RUNTIME`: the runtime package's name, `haiccing/base-runtime-minimal`.
