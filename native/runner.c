/*
 * hiyu-runner: start one program, wait for it, report what it cost.
 *
 *   hiyu-runner <stdin> <stdout> <stderr> <timeoutMs> <memBytes> <outBytes> <program> [args...]
 *
 * Prints one JSON object on stdout. The measuring happens here rather than in Node so
 * that event-loop latency and pipe traffic never end up inside the reported time.
 *
 * Windows: a job object contains the whole process tree, so closing this process (cancel,
 * crash) always takes the measured program with it. CPU time comes from the cycle counter,
 * because GetProcessTimes only ticks every 15.6 ms.
 * POSIX: a process group plus wait4() resource usage.
 */

#ifdef _WIN32

#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <psapi.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#include <intrin.h>

static int fail(const char *what) {
  printf("{\"ok\":false,\"error\":\"%s\",\"code\":%lu}\n", what, GetLastError());
  return 0;
}

/* Quote one argument so CommandLineToArgvW in the child gives it back unchanged. */
static wchar_t *append_arg(wchar_t *p, const wchar_t *arg) {
  if (*arg && !wcspbrk(arg, L" \t\n\v\"")) {
    while (*arg) *p++ = *arg++;
    return p;
  }
  *p++ = L'"';
  for (;;) {
    size_t slashes = 0;
    while (*arg == L'\\') { arg++; slashes++; }
    if (!*arg) {
      for (size_t i = 0; i < slashes * 2; i++) *p++ = L'\\';
      break;
    }
    if (*arg == L'"') {
      for (size_t i = 0; i < slashes * 2 + 1; i++) *p++ = L'\\';
    } else {
      for (size_t i = 0; i < slashes; i++) *p++ = L'\\';
    }
    *p++ = *arg++;
  }
  *p++ = L'"';
  return p;
}

static HANDLE open_file(const wchar_t *path, BOOL write) {
  SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
  return CreateFileW(path, write ? GENERIC_WRITE : GENERIC_READ,
                     FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, &sa,
                     write ? CREATE_ALWAYS : OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
}

static unsigned long long size_of(HANDLE h) {
  LARGE_INTEGER s;
  return GetFileSizeEx(h, &s) ? (unsigned long long)s.QuadPart : 0;
}

int main(void) {
  int argc;
  wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!argv || argc < 8) return fail("usage");

  double timeout_ms = _wtof(argv[4]);
  unsigned long long mem_limit = _wcstoui64(argv[5], NULL, 10);
  unsigned long long out_limit = _wcstoui64(argv[6], NULL, 10);

  /* The child must not inherit the pipes we answer on. */
  SetHandleInformation(GetStdHandle(STD_INPUT_HANDLE), HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(GetStdHandle(STD_OUTPUT_HANDLE), HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(GetStdHandle(STD_ERROR_HANDLE), HANDLE_FLAG_INHERIT, 0);
  /* A crashing program should return an exit code, not open a dialog. */
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);

  HANDLE in = open_file(argv[1], FALSE);
  HANDLE out = open_file(argv[2], TRUE);
  HANDLE err = open_file(argv[3], TRUE);
  if (in == INVALID_HANDLE_VALUE || out == INVALID_HANDLE_VALUE || err == INVALID_HANDLE_VALUE)
    return fail("cannot open redirected files");

  size_t room = 1;
  for (int i = 7; i < argc; i++) room += wcslen(argv[i]) * 2 + 4;
  wchar_t *cmd = malloc(room * sizeof *cmd), *p = cmd;
  if (!cmd) return fail("out of memory");
  for (int i = 7; i < argc; i++) {
    if (i > 7) *p++ = L' ';
    p = append_arg(p, argv[i]);
  }
  *p = 0;

  HANDLE job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim = {0};
  lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
  if (mem_limit) {
    lim.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_JOB_MEMORY;
    lim.JobMemoryLimit = (SIZE_T)mem_limit;
  }
  if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &lim, sizeof lim))
    return fail("cannot create job object");

  STARTUPINFOW si = {0};
  si.cb = sizeof si;
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = in; si.hStdOutput = out; si.hStdError = err;
  PROCESS_INFORMATION pi;
  /* No CREATE_NO_WINDOW: that would start a console host for every run, inside our job and our
     timings. The program shares this helper's console, which Node already created hidden. */
  if (!CreateProcessW(argv[7], cmd, NULL, NULL, TRUE,
                      CREATE_SUSPENDED | ABOVE_NORMAL_PRIORITY_CLASS, NULL, NULL, &si, &pi))
    return fail("cannot start program");
  if (!AssignProcessToJobObject(job, pi.hProcess)) {
    fail("cannot contain program");
    TerminateProcess(pi.hProcess, 1);
    return 0;
  }

  LARGE_INTEGER freq, t0, t1;
  QueryPerformanceFrequency(&freq);
  const char *status = "ok";
  unsigned long long tsc0 = __rdtsc();
  QueryPerformanceCounter(&t0);
  ResumeThread(pi.hThread);
  for (;;) {
    DWORD w = WaitForSingleObject(pi.hProcess, 20);
    QueryPerformanceCounter(&t1);
    if (w != WAIT_TIMEOUT) break;
    double elapsed = (double)(t1.QuadPart - t0.QuadPart) * 1000.0 / (double)freq.QuadPart;
    if (elapsed > timeout_ms) status = "timeout";
    else if (out_limit && (size_of(out) > out_limit || size_of(err) > out_limit)) status = "output-limit";
    else continue;
    TerminateJobObject(job, 1);
    WaitForSingleObject(pi.hProcess, 5000);
    QueryPerformanceCounter(&t1);
    break;
  }
  unsigned long long tsc1 = __rdtsc();
  double wall = (double)(t1.QuadPart - t0.QuadPart) * 1000.0 / (double)freq.QuadPart;

  DWORD code = 1;
  GetExitCodeProcess(pi.hProcess, &code);
  ULONG64 cycles = 0;
  QueryProcessCycleTime(pi.hProcess, &cycles);
  PROCESS_MEMORY_COUNTERS mem = {0};
  mem.cb = sizeof mem;
  GetProcessMemoryInfo(pi.hProcess, &mem, sizeof mem);
  JOBOBJECT_BASIC_ACCOUNTING_INFORMATION acct = {0};
  QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &acct, sizeof acct, NULL);
  QueryInformationJobObject(job, JobObjectExtendedLimitInformation, &lim, sizeof lim, NULL);

  /* Cycle time is counted in time-stamp-counter units; calibrate them against this run. */
  double per_ms = wall > 0 ? (double)(tsc1 - tsc0) / wall : 0;
  double cpu = per_ms > 0 ? (double)cycles / per_ms : 0;
  double job_cpu = (double)(acct.TotalUserTime.QuadPart + acct.TotalKernelTime.QuadPart) / 10000.0;
  unsigned long long peak = mem.PeakWorkingSetSize;
  /* The root process alone would under-report a program that spawns helpers. */
  if (acct.TotalProcesses > 1) {
    if (job_cpu > cpu) cpu = job_cpu;
    if (lim.PeakJobMemoryUsed > peak) peak = lim.PeakJobMemoryUsed;
  }

  printf("{\"ok\":true,\"status\":\"%s\",\"exit\":%lu,\"wallMs\":%.4f,\"cpuMs\":%.4f,\"cycles\":%llu,"
         "\"peakBytes\":%llu,\"commitBytes\":%llu,\"faults\":%lu,\"processes\":%lu}\n",
         status, code, wall, cpu, (unsigned long long)cycles, peak,
         (unsigned long long)lim.PeakJobMemoryUsed, acct.TotalPageFaultCount, acct.TotalProcesses);
  return 0;
}

#else

#define _GNU_SOURCE
#define _DARWIN_C_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static volatile pid_t child = 0;

static void on_tick(int s) { (void)s; }
static void on_term(int s) {
  (void)s;
  if (child > 0) kill(-child, SIGKILL);
  _exit(1);
}

static double now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000.0 + t.tv_nsec / 1e6;
}

/* Resident memory of the program right now. Limiting address space instead would break runtimes
   such as the JVM, Go and Node, which reserve far more than they use. */
static unsigned long long resident(pid_t pid) {
#ifdef __linux__
  char path[64];
  unsigned long long pages = 0;
  snprintf(path, sizeof path, "/proc/%d/statm", (int)pid);
  FILE *f = fopen(path, "r");
  if (!f) return 0;
  if (fscanf(f, "%*u %llu", &pages) != 1) pages = 0;
  fclose(f);
  return pages * (unsigned long long)sysconf(_SC_PAGESIZE);
#else
  (void)pid;
  return 0;
#endif
}

static unsigned long long size_of(int fd) {
  struct stat s;
  return fstat(fd, &s) == 0 ? (unsigned long long)s.st_size : 0;
}

static int fail(const char *what) {
  printf("{\"ok\":false,\"error\":\"%s\",\"code\":%d}\n", what, errno);
  return 0;
}

int main(int argc, char **argv) {
  if (argc < 8) return fail("usage");
  double timeout_ms = atof(argv[4]);
  unsigned long long mem_limit = strtoull(argv[5], NULL, 10);
  unsigned long long out_limit = strtoull(argv[6], NULL, 10);

  int in = open(argv[1], O_RDONLY | O_CLOEXEC);
  int out = open(argv[2], O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
  int err = open(argv[3], O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
  if (in < 0 || out < 0 || err < 0) return fail("cannot open redirected files");

  struct sigaction tick = {0}, term = {0};
  tick.sa_handler = on_tick;
  term.sa_handler = on_term;
  sigaction(SIGALRM, &tick, NULL);
  sigaction(SIGTERM, &term, NULL);
  sigaction(SIGINT, &term, NULL);

  int gate[2];
  if (pipe(gate)) return fail("cannot create pipe");
  fcntl(gate[1], F_SETFD, FD_CLOEXEC);

  double t0 = now_ms();
  pid_t pid = fork();
  if (pid < 0) return fail("cannot fork");
  if (pid == 0) {
    setpgid(0, 0);
    signal(SIGTERM, SIG_DFL);
    signal(SIGINT, SIG_DFL);
    signal(SIGALRM, SIG_DFL);
    /* A deep stack for compiled programs, as on Windows. Not for language runtimes: their
       threads would each reserve this much. */
    struct rlimit stack;
    const char *stack_mb = getenv("HIYU_STACK_MB");
    if (stack_mb && getrlimit(RLIMIT_STACK, &stack) == 0) {
      rlim_t want = (rlim_t)atoi(stack_mb) << 20;
      stack.rlim_cur = stack.rlim_max == RLIM_INFINITY || stack.rlim_max > want ? want : stack.rlim_max;
      setrlimit(RLIMIT_STACK, &stack);
    }
    dup2(in, 0);
    dup2(out, 1);
    dup2(err, 2);
    close(gate[0]);
    execvp(argv[7], argv + 7);
    int why = errno;
    if (write(gate[1], &why, sizeof why) < 0) _exit(126);
    _exit(127);
  }
  child = pid;
  setpgid(pid, pid);
  close(gate[1]);

  struct itimerval every = { { 0, 20000 }, { 0, 20000 } };
  setitimer(ITIMER_REAL, &every, NULL);

  const char *status = "ok";
  int st = 0;
  struct rusage ru;
  memset(&ru, 0, sizeof ru);
  while (wait4(pid, &st, 0, &ru) < 0 && errno == EINTR) {
    if (now_ms() - t0 > timeout_ms) status = "timeout";
    else if (out_limit && (size_of(out) > out_limit || size_of(err) > out_limit)) status = "output-limit";
    else if (mem_limit && resident(pid) > mem_limit) status = "memory-limit";
    else continue;
    kill(-pid, SIGKILL);
  }
  double wall = now_ms() - t0;
  struct itimerval off = {0};
  setitimer(ITIMER_REAL, &off, NULL);
  kill(-pid, SIGKILL);

  int why;
  if (read(gate[0], &why, sizeof why) == sizeof why) { errno = why; return fail("cannot start program"); }

  double cpu = ru.ru_utime.tv_sec * 1000.0 + ru.ru_utime.tv_usec / 1000.0 +
               ru.ru_stime.tv_sec * 1000.0 + ru.ru_stime.tv_usec / 1000.0;
  unsigned long long peak = (unsigned long long)ru.ru_maxrss;
#ifndef __APPLE__
  peak *= 1024;
#endif
  int code = WIFSIGNALED(st) ? 128 + WTERMSIG(st) : WEXITSTATUS(st);
  printf("{\"ok\":true,\"status\":\"%s\",\"exit\":%d,\"wallMs\":%.4f,\"cpuMs\":%.4f,\"cycles\":0,"
         "\"peakBytes\":%llu,\"commitBytes\":0,\"faults\":%ld,\"processes\":1}\n",
         status, code, wall, cpu, peak, ru.ru_minflt + ru.ru_majflt);
  return 0;
}

#endif
