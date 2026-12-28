export type SideId = 'a' | 'b';
export type Option = { value: string; label: string };
export type Toolchain = { id: string; name: string; version: string; path: string; standards: Option[]; defaultStandard: string; modes: Option[]; defaultMode: string };
export type Language = { id: string; label: string; ext: string; hint: string; toolchains: Toolchain[] };
export type Environment = { languages: Language[]; system: { cpu: string; threads: number; memory: number; os: string }; config: { paths: string[] } };

/** What one pane remembers for one language. */
export type Draft = { toolchain: string; standard: string; mode: string; flags: string; code: string };
export type SideState = { language: string; drafts: Record<string, Draft> };
export type Case = { id: string; name: string; stdin: string };
export type Settings = { effort: 'quick' | 'standard' | 'thorough'; timeoutSeconds: number; memoryMB: number; compare: string; tolerance: number };
export type Workspace = {
  a: SideState;
  b: SideState;
  cases: Case[];
  scaling: { enabled: boolean; template: string; sizes: string };
  settings: Settings;
};

export type Diagnostic = { line: number; column: number; severity: 'error' | 'warning'; message: string };
export type Ratio = { value: number; low: number; high: number; verdict: 'faster' | 'slower' | 'same' };
export type Metric = { group: string; key: string; label: string; unit: string; a: number; b: number; better: 'lower' | null; ratio: number | null; note?: string };
export type SideInfo = { language: string; languageLabel: string; toolchain: string; standard: string; mode: string; flags: string };
export type Growth = { exponent: number; r2: number; points: number } | null;
export type Stats = { n: number; median: number; mean: number; min: number; max: number; p95: number; stdev: number; cv: number };
export type Result = {
  id: string;
  createdAt: string;
  durationMs: number;
  cloud?: boolean;
  system: Environment['system'];
  settings: { effort: string; rounds: number; planned: number; warmups: number };
  sides: { a: SideInfo; b: SideInfo };
  checked: number;
  speed: { total: Ratio; compute: Ratio | null; tooShort: SideId[] };
  score: { time: number; compute: number | null; cpu: number | null; memory: number };
  rounds: { a: number[]; b: number[] };
  stats: { a: Stats; b: Stats };
  startup: { a: number; b: number };
  wins: number;
  cases: { name: string; inputBytes: number; outputBytes: number; a: number; b: number; speedup: number; peakA: number; peakB: number }[];
  metrics: Metric[];
  scaling: { points: { n: number; a: number; b: number; speedup: number }[]; a: Growth; b: Growth } | null;
  insights: { tone: 'good' | 'warn' | 'info'; title: string; text: string }[];
  outputs: { name: string; a: string; b: string }[];
};

export type DiffRow = { line: number; a: string | null; b: string | null; differs: boolean };
export type Diff = { line: number; column: number; mark: number; linesA: number; linesB: number; rows: DiffRow[] };
export type SideProblem = { side?: SideId; message?: string; log?: string; diagnostics?: Diagnostic[] };
export type FailureEvent = {
  type: 'failure';
  kind: 'setup' | 'compile' | 'runtime' | 'mismatch' | 'internal';
  message: string;
  detail: SideProblem & { sides?: SideProblem[]; input?: string; stdin?: string; diff?: Diff; passed?: number; total?: number };
};
export type Place = 'cloud' | 'local';
export type Stage = 'queue' | 'build' | 'check' | 'warmup' | 'measure' | 'scale' | 'analyze';
export type TestEvent =
  | { type: 'stage'; stage: Stage; done?: number; total?: number; retry?: boolean }
  | { type: 'sample'; a: number; b: number }
  | { type: 'result'; result: Result }
  | { type: 'cancelled' }
  | FailureEvent;
export type RunOutput = { type: 'output'; stdout: string; stdoutBytes: number; stderr: string; diagnostics: Diagnostic[]; problem: string | null; cloud?: boolean; wallMs: number; cpuMs: number; peakBytes: number; compileMs: number | null };
