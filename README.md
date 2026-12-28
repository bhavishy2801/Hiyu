# Hiyu

Put two programs side by side. Hiyu checks that they print the same answers, then measures which one is faster, by how much, and at what cost in memory and CPU time.

Programs are built and run in the cloud, so you do not need any compiler or language installed. Hiyu itself is a website and a desktop app with the same interface.

## Start

The desktop app needs nothing else: run the installer in `release/`. To run the website or build from source, you need Node.js 22 or newer.

```
npm install
npx install-electron
```

| Command | What it does |
|---|---|
| `npm start` | Builds and serves the website at http://localhost:4747 (set `PORT` to change it) |
| `npm run desktop` | Builds and opens the desktop app |
| `npm run dist` | Packages the desktop app into `release/` |
| `npm run dev` | Website with hot reload, for working on Hiyu |
| `npm test` | Tests |
| `npm run test:cloud` | Tries every cloud language for real; add names to try only those, or `-- --all-versions` |

## Put the website online

`vercel.json` holds everything Vercel needs: import the repository there and deploy, with no settings to change. The hosted site is only static files. Visitors' browsers send tests straight to the cloud, so "Run on this computer" is left out there. For any other static host, run `npm run build:hosted` and upload `web/dist`.

## Where programs run

Choose under **Cloud** in the top bar.

**Cloud** (the default). Nothing to install, and your computer does none of the work. Hiyu sends its engine and both programs to one machine at [Wandbox](https://wandbox.org), a free public service with hundreds of compilers. Both are built and run there in turns, so they compete under the same conditions.

- Your code and inputs leave your computer. Do not send anything secret.
- A test can use about 70 seconds, and each run at most 20 seconds of processor time and 1200 MB.
- The machines are shared and often busy, so elapsed time says little. The cloud compares **processor time**: the work a program does, without the time it waits for its turn. For programs that use several threads or wait on purpose, compare on your own computer.
- It depends on a service that Hiyu does not control. If Wandbox is down or changes, the cloud stops working until it is back or `engine/cloud/` is adapted.

- A language that nobody used recently loads slowly, up to a minute. Hiyu then tries once more by itself.
- Groovy starts so slowly there that single programs run, but a full comparison often runs out of time.
- Go from 1.20 and Zig from 0.14 are left out: they compile their standard library first, which takes longer than a test can have there. The latest offered are Go 1.16 and Zig 0.13.
- Swift there has no Foundation, `async` or Dispatch. Kotlin, Dart and Fortran are not offered by the service; Crystal is, but does not start.

**This computer.** Uses the compilers and interpreters you have installed. Steadier numbers, longer tests, nothing is sent anywhere. The languages window shows what was found and lets you add folders to search.

## Languages

The list of versions comes from the service, so it stays current: C++98 to C++26 and C90 to C23 with many GCC and Clang versions, CPython and PyPy, JavaScript, TypeScript, Java, C#, Go, Rust, Ruby, PHP and more. The languages window has the full list. On your own computer: C, C++, Python, JavaScript, TypeScript, Java, C#, Go, Rust, Ruby, PHP and Lua.

## How a test works

1. **Build.** Both programs are compiled. Errors appear in the editors.
2. **Compare outputs.** Both run on every input. If the answers differ, the test stops and shows the first difference.
3. **Measure.** The programs take turns, swapping who goes first each round, so slowdowns of the whole machine affect both. An empty program in the same language is timed alongside to separate startup from your code.
4. **Try larger inputs** (optional). A template generates inputs of growing size to estimate how time grows with n.

The headline is the ratio of median times (processor times in the cloud) over one pass of all inputs, with a 95% bootstrap interval. If that interval includes 1, or the difference is under 1%, Hiyu reports no clear difference.

**Overall optimization** is the weighted geometric mean of the improvements in time, CPU time and peak memory. In the cloud, time already is CPU time, so there are two parts. The weights are yours to change.

Loop nesting, decision points and lines of code come from a quick reading of the source, not a full parser. Treat them as estimates.

## Safety

In the cloud, programs run in the service's sandbox and cannot touch your computer.

On your own computer, Hiyu runs the code you give it with your own permissions, just as a terminal would. Time, memory and output are limited, but this is not a sandbox: only test code you trust. For the same reason the website accepts connections from this computer only, and refuses requests from other sites. Do not put it on a public server without isolating each run in a container or virtual machine.

## Layout

| Folder | Contents |
|---|---|
| `engine/` | Toolchain detection, building, measuring, statistics |
| `engine/cloud/` | Cloud client, compiler catalogue, and the entry point that runs in the cloud |
| `native/` | `runner.c`, the small helper that runs one program and reports its cost |
| `server/` | API and website server |
| `web/` | Interface (React, Monaco) |
| `desktop/` | Electron shell |

The Windows helper is included. On Linux (including the cloud) and macOS it is compiled on first use and needs `cc`, `gcc` or `clang`.
