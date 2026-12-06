# base-package-unpack

A package unpacking itself into a deployment by folder operations, its runtime last; each step a command, recorded.

Carried by a package with a `deploy.js`, which hands over to its own copy
with a few lines, naming itself. Deploy is build: the runtime plane
made, the list's bundles placed, the package's own layers laid, the
folders committed into the repository, then the runtime started on the
complete folder. Each step a command, `unpack/<step>`, its record in the
runtime plane's done.

## Links

- [internal](internal/)
- [test](test/)

## Folders

```
<work>/
  sources/                         found by position: <org>/manifest.json, bundles, addons
  mrepos/boot/<name>/              the deployment, <dir>
    .git/                          p2p-git, every layer a branch
    packages/<org>/<package>.bundle  the list placed, hard linked from the sources
    packages/addons/<sha256>
    runtime/inbox/.layer.json      the runtime plane: its folders, each a layer
    runtime/done/.layer.json
    runtime/done/17965/179655/1796558400123.json   a step's record
    runtime.lock                   the runtime's lock (not committed)
```

## Design

- **One unpacking module**, carried by each package as its own copy; a
  kind of unpacking brought in with the first package that needs it:
  here the runtime plane, a list placed, a package's own layers, the
  commit, the runtime started.
- **Every step a command**, its record the request record
  (`base-request-read-only`), written into the runtime plane's done
  folder, committed with the folders: the history starts at the first
  step and reads as commands done.
- **A listed package's own unpacking**, invoked by it from its own copy:
  not built yet.

## Tests

- `brittle-bare test/*.test.js` (Bare installed): stand-in packages and a stand-in runtime, bundles made by the test, in a work folder each; each test by its name in [test/](test/).
