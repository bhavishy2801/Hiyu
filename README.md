<p align="center">
  <a href="https://hiyu.bhavishy.dev"><img src="docs/banner.svg" width="100%" alt="Hiyu: find out which code is faster. Two bars race: nested loops take 238 ms, a hash map 9.94 ms, 24 times faster." /></a>
</p>

<p align="center">
  <a href="https://hiyu.bhavishy.dev/app/"><b>Open in your browser</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://github.com/bhavishy2801/Hiyu/releases/latest/download/Hiyu-Setup.exe"><b>Download for Windows</b></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#how-a-test-works">How it works</a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#work-on-hiyu">Work on Hiyu</a>
</p>

Put two programs side by side. Hiyu checks that they print the same answers, then measures which one is faster, by how much, and at what cost in memory. It offers 30 languages in 182 versions, and nothing needs to be installed.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="web/public/shots/daylight.webp" />
  <img src="web/public/shots/midnight.webp" alt="The Hiyu editor: two C++ programs side by side, and below them the verdict, 24.0 times faster, with the timing of every round." />
</picture>

## What you get

### A wrong answer never wins

Both programs run on every input first. If they disagree, the test stops at the first character that differs. Here the candidate keeps its sum in 32 bits:

<img src="docs/mismatch.webp" alt="Hiyu reports that the outputs differ on the input 100,000 and marks the first differing character." />

### More than one number

Time, memory, compile time, program size, code complexity, and how the time grows with the input. An overall score combines what matters to you.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/scorecard-light.webp" />
  <img src="docs/scorecard-dark.webp" alt="The scorecard: every measure for both programs, an overall score with sliders, remarks, and a chart of time against input size." />
</picture>

### It tells you which change made it faster

**Explain** takes the candidate's changes apart, builds every mix of them, and measures what each one brings. Changes that only work together are kept together. If some bring nothing, one click takes them out again, and if the compiler makes exactly the same program with or without a change, Hiyu says so.

<img src="docs/blame.webp" alt="Three changes to a C++ program: a hash map brings 1.66 times, faster input 1.40 times, and a bit trick has no effect." />

### It finds the input that hurts

**Worst case** runs the same kind of values sorted, reversed, all equal and more. Here a quicksort that keeps up on random numbers falls far behind on sorted ones.

<img src="docs/shapes.webp" alt="Times of a merge sort and a quicksort for seven arrangements of the same numbers." />

### It turns a speedup into something you can picture

**Biggest n** runs larger and larger inputs to find how much each program finishes within a time limit, and checks that both still print the same answer there.

<img src="docs/reach.webp" alt="In one second the nested loops handle 43,500 numbers, and the hash map at least 1,300,000." />

### It finds the input that breaks your code

**Find a mismatch** runs both programs on small random inputs until they disagree or one of them crashes, then looks for an even smaller input that shows the problem. One click adds it to your tests.

<img src="docs/hunt.webp" alt="Hiyu found that for the input 1, -7 the reference prints -7 and the candidate prints 0." />

### It ranks compilers, versions and flags

**Rank builds** compiles one program with several optimization levels, compiler versions or language standards, checks that every build prints the same, and times them in turns.

<img src="docs/rank.webp" alt="A table of builds of one C++ program, sorted by processor time, with memory, size and compile time." />

### And more

- **Expected answers.** Two programs can agree and both be wrong. Give an input its known answer to catch that.
- **Is it worth it?** Enter how often the program runs to see what the speedup saves in a year, and when your work has paid off.
- **Estimates.** After a test with growing inputs, enter any size to see how long each program should take, and where one overtakes the other.
- **Generated inputs.** Write a template such as `{{n}}` and `{{ints n 1 1000}}` instead of pasting numbers.
- **Share links.** The whole comparison fits inside the link. Nothing is uploaded, and opening one never overwrites your own work. Very large inputs can be saved and opened as a file instead.
- **Pictures.** Save the verdict as an image for a post or a chat.
- **Code changes.** See both programs with their differences marked.
- **Commands.** <kbd>Ctrl</kbd> <kbd>K</kbd> opens every action, <kbd>Ctrl</kbd> <kbd>Enter</kbd> starts the test.

### Real results from the built-in examples

| Example | Reference | Candidate | Reference time | Candidate time | Speedup | 95% interval |
|---|---|---|--:|--:|--:|--:|
| Counting pairs | Nested loops (C++) | Hash map (C++) | 238 ms | 9.94 ms | **24.0×** | 19.1× to 25.7× |
| Matrix multiply | Column by column (C++) | Row by row (C++) | 104 ms | 76.7 ms | **1.36×** | 1.19× to 1.50× |
| Prime numbers | Trial division (Python) | Sieve (Python) | 439 ms | 34.2 ms | **12.8×** | 9.70× to 13.9× |
| Collatz chains | Python (Python) | C++ (C++) | 846 ms | 10.1 ms | **83.5×** | 62.8× to 87.3× |
| Unique values | Array search (JavaScript) | Set (JavaScript) | 827 ms | 83.3 ms | **9.93×** | 8.28× to 11.1× |

Processor time, measured in the cloud on 28 December 2026. Open any of them from **Examples** and run it again.

### Five themes

Midnight, Carbon, Evergreen, Daylight and Sand. The code editor and the desktop window follow along.

<img src="docs/themes.webp" alt="The Hiyu editor cut into five slices, one in each theme." />

## Get it

| | In your browser | On Windows |
|---|---|---|
| Start | [hiyu.bhavishy.dev](https://hiyu.bhavishy.dev) | [Download the installer](https://github.com/bhavishy2801/Hiyu/releases/latest/download/Hiyu-Setup.exe) |
| Runs programs in the cloud | Yes | Yes |
| Runs programs on your own computer | No | Yes, with the languages you have installed |
| Needs | Any recent browser | 64-bit Windows 10 or 11 |

The installer is not signed yet, so Windows may ask you to confirm it: choose **More info**, then **Run anyway**.

## Languages

<details>
<summary>All 30 languages in the cloud</summary>

| Language | Versions | Standards |
|---|---|---|
| C++ | GCC 13.2.0, GCC 12.3.0, GCC 11.4.0, GCC 10.5.0 and 10 more | C++26, C++23, C++20, C++17, C++14, C++11, C++98 |
| C | GCC 13.2.0, GCC 12.3.0, GCC 11.4.0, GCC 10.5.0 and 10 more | C23, C17, C11, C99, C90 |
| Python | Python 3.15.2, Python 3.14.10, Python 3.13.18, Python 3.12.16 and 13 more |  |
| JavaScript | Node 20.17.0, Node 18.20.4 |  |
| TypeScript | TypeScript 5.6.2 |  |
| Java | JDK 22, JDK 21 | Java 22, Java 21, Java 17, Java 11, Java 8 |
| C# | .NET 8.0.402, .NET 6.0.425, Mono 6.12.0.199, Mono 5.20.1.34 | C# 12, C# 11, C# 10, C# 9, C# 8, C# 7.3, C# 6 |
| Go | Go 1.16.3, Go 1.15.11, Go 1.14.15 | Go 1.16, Go 1.15, Go 1.14, Go 1.13, Go 1.12, Go 1.11, Go 1.10 |
| Rust | Rust 1.100.0, Rust 1.99.1, Rust 1.98.1, Rust 1.97.1 and 33 more | Edition 2024, Edition 2021, Edition 2018, Edition 2015 |
| Swift | Swift 6.0.1 (no Foundation), Swift 5.10.1 (no Foundation) | Swift 6 mode, Swift 5 mode |
| Ruby | Ruby 4.0.2, Ruby 3.4.9, Ruby 3.3.11, Ruby 3.2.11 and 4 more |  |
| PHP | PHP 8.3.12, PHP 8.2.24, PHP 8.1.30, PHP 8.0.30, PHP 7.4.33, PHP 5.6.40 |  |
| Scala | Scala 3.5.1, Scala 3.3.4, Scala 2.13.15 |  |
| Haskell | GHC 9.10.1, GHC 9.0.1, GHC 8.10.4 | GHC2021, Haskell 2010, Haskell 98 |
| Julia | Julia 1.10.5, Julia 1.6.1, Julia 1.0.5 |  |
| R | R 4.4.1 |  |
| Perl | Perl 5.44.0, Perl 5.42.0, Perl 5.40.0, Perl 5.38.0 and 5 more |  |
| Lua | Lua 5.4.7, Lua 5.3.6, Lua 5.2.4, LuaJIT 2.0.5, LuaJIT 2.0.4, LuaJIT 2.0.3 |  |
| D | DMD 2.109.1 |  |
| Nim | Nim 2.4.2, Nim 2.2.12, Nim 2.2.10, Nim 2.2.8 and 25 more |  |
| Zig | Zig 0.13.0, Zig 0.9.1 |  |
| OCaml | OCaml 5.2.0, OCaml 4.14.2 |  |
| Pascal | Free Pascal 3.2.2 | FPC mode, ObjFPC mode, Delphi mode, Turbo Pascal mode |
| Elixir | Elixir 1.17.3, Elixir 1.16.3 |  |
| Erlang | Erlang 27.1, Erlang 26.2.5.3, Erlang 25.3.2.13 |  |
| Groovy | Groovy 4.0.23 |  |
| Common Lisp | SBCL 2.4.9, CLISP 2.49 |  |
| Pony | Pony 0.58.5 |  |
| Bash | Bash |  |
| SQL (SQLite) | SQLite 3.46.1, SQLite 3.35.5 |  |

</details>

The app asks the service for the current list each time, so it can be newer than this table. On your own computer, Hiyu finds C, C++, Python, JavaScript, TypeScript, Java, C#, Go, Rust, Ruby, PHP and Lua.

## How a test works

```mermaid
flowchart LR
  A[Build both] --> B{Same answers?}
  B -- No --> C[Show the first difference]
  B -- Yes --> D[Run in turns]
  D --> E[Larger inputs]
  E --> F[Verdict with 95% interval]
```

1. **Build.** Both programs are compiled. Errors appear in the editors.
2. **Compare outputs.** Both run on every input. If the answers differ, the test stops and shows the first difference.
3. **Measure.** The programs take turns, swapping who goes first each round, so slowdowns of the whole machine affect both. An empty program in the same language is timed alongside to separate startup from your code.
4. **Try larger inputs** (optional). A template generates inputs of growing size to estimate how time grows with n.

The headline is the ratio of median times (processor times in the cloud) over one pass of all inputs, with a 95% bootstrap interval. If that interval includes 1, or the difference is under 1%, Hiyu reports no clear difference.

**Overall optimization** is the weighted geometric mean of the improvements in time, CPU time and peak memory. In the cloud, time already is CPU time, so there are two parts. The weights are yours to change.

Loop nesting, decision points and lines of code come from a quick reading of the source, not a full parser. Treat them as estimates.

## Where programs run

Choose under **Cloud** in the top bar.

**Cloud** (the default). Nothing to install, and your computer does none of the work. Hiyu sends its engine and both programs to one machine at [Wandbox](https://wandbox.org), a free public service with hundreds of compilers. Both are built and run there in turns, so they compete under the same conditions.

- Your code and inputs leave your computer. Do not send anything secret.
- A test can use about 70 seconds, and each run at most 20 seconds of processor time and 1200 MB.
- The machines are shared and often busy, so elapsed time says little. The cloud compares **processor time**: the work a program does, without the time it waits for its turn. For programs that use several threads or wait on purpose, compare on your own computer.
- Explaining a speedup takes both programs in one language. It tries every mix of at most 3 changes in the cloud and 4 on your computer; with more, neighbors are joined.
- A search for a mismatch lasts at most 40 seconds, and a ranking takes at most 8 builds. When time runs short, the last builds are left out and marked.
- It depends on a service that Hiyu does not control. If Wandbox is down or changes, the cloud stops working until it is back or `engine/cloud/` is adapted.
- A language that nobody used recently loads slowly, up to a minute. Hiyu then tries once more by itself.
- Groovy starts so slowly there that single programs run, but a full comparison often runs out of time.
- Go from 1.20 and Zig from 0.14 are left out: they compile their standard library first, which takes longer than a test can have there. The latest offered are Go 1.16 and Zig 0.13.
- Swift there has no Foundation, `async` or Dispatch. Kotlin, Dart and Fortran are not offered by the service; Crystal is, but does not start.

**This computer.** Uses the compilers and interpreters you have installed. Steadier numbers, longer tests, nothing is sent anywhere. The languages window shows what was found and lets you add folders to search.

## Safety

In the cloud, programs run in the service's sandbox and cannot touch your computer.

On your own computer, Hiyu runs the code you give it with your own permissions, just as a terminal would. Time, memory and output are limited, but this is not a sandbox: only test code you trust. For the same reason the website accepts connections from this computer only, and refuses requests from other sites. Do not put it on a public server without isolating each run in a container or virtual machine.

## Work on Hiyu

You need Node.js 22 or newer.

```
npm install
npx install-electron
npm start
```

| Command | What it does |
|---|---|
| `npm start` | Builds and serves the website at http://localhost:4747 (set `PORT` to change it) |
| `npm run dev` | Website with hot reload |
| `npm run desktop` | Builds and opens the desktop app |
| `npm run dist` | Packages the desktop app into `release/` |
| `npm test` | Tests |
| `npm run test:cloud` | Tries every cloud language for real; add names to try only those, or `-- --all-versions` |
| `node scripts/languages.js` | Refreshes the language list on the home page |

**Website.** `vercel.json` holds everything Vercel needs: import the repository and deploy. The hosted site is only static files, and visitors' browsers send tests straight to the cloud. For another static host, run `npm run build:hosted` and upload `web/dist`.

**Windows release.** Set the version with `npm version 1.3.1 --no-git-tag-version`, commit, and push a matching tag such as `v1.3.1`. GitHub Actions then builds the installer, runs the quick tests and publishes the release that the download links point to.

### Layout

| Folder | Contents |
|---|---|
| `engine/` | Toolchain detection, building, measuring, statistics; `lab.js` holds the mismatch search and the build ranking, `blame.js` explains a speedup, `probe.js` finds the worst case and the biggest n |
| `engine/cloud/` | Cloud client, compiler catalogue, and the entry point that runs in the cloud |
| `native/` | `runner.c`, the small helper that runs one program and reports its cost |
| `server/` | API and website server |
| `web/` | Home page, and the app in `web/app` (React, Monaco) |
| `desktop/` | Electron shell |

The Windows helper is included. On Linux (including the cloud) and macOS it is compiled on first use and needs `cc`, `gcc` or `clang`.
