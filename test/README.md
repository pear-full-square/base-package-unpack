# test/

The tests of base-package-unpack, a section per file, each test by its name.

## `unpack.test.js`

- a stand-in list unpacked: the plane made, the list placed, nothing laid, the folders committed, its runtime started last; each step a line and a record, complete; exit 0
- again, its runtime running: Deployed already, nothing changed, no record
- again, its runtime stopped: each step run again, what is there kept, its runtime started again, ready by a runtime/start after this deploy's commit
- a package's own layer: laid as a folder, committed as its branch
- a list without haiccing/base-runtime-minimal: failed at unpack/start, its record failed, its why last on stderr, exit 1
- a runtime that dies at once: failed at unpack/start in under the bound, saying nothing; one that fails saying why: its why from its record
- a runtime that takes its lock and never commits: failed at unpack/start in about the bound given, saying nothing; the runtime left running stopped
- a package of the list not in the sources, or no work folder: failed at unpack/place, recorded, nothing started
