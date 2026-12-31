// Ready-made comparisons.
export type Example = {
  /** Used in links from the home page. */
  id: string;
  name: string;
  about: string;
  a: { language: string; code: string };
  b: { language: string; code: string };
  /** With size, stdin is a template expanded for that n. */
  cases: { name: string; stdin: string; size?: number }[];
  scaling?: { template: string; sizes: string };
  hunt: { template: string; min: number; max: number };
};

const PAIRS_READ = `#include <iostream>
#include <unordered_map>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    int n;
    long long target;
    std::cin >> n >> target;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
`;

const COLLATZ_CPP = `#include <iostream>

// Longest Collatz chain below the limit.
int main() {
    long long limit;
    std::cin >> limit;
    long long best = 0, start = 0;
    for (long long i = 1; i < limit; ++i) {
        long long n = i, steps = 0;
        while (n != 1) {
            n = n % 2 ? 3 * n + 1 : n / 2;
            ++steps;
        }
        if (steps > best) {
            best = steps;
            start = i;
        }
    }
    std::cout << start << " " << best << "\\n";
}
`;

const matrix = (order: string) => `#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> a(n * n), b(n * n), c(n * n, 0.0);
    for (int i = 0; i < n * n; ++i) {
        a[i] = i % 7 + 1;
        b[i] = i % 5 + 1;
    }

${order}
    double trace = 0;
    for (int i = 0; i < n; ++i) trace += c[i * n + i];
    std::cout << static_cast<long long>(trace) << "\\n";
}
`;

const tweaks = (setup: string, map: string, test: string) => `#include <iostream>
#include <map>
#include <unordered_map>
#include <vector>

int main() {
${setup}    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int& x : a) std::cin >> x;

    ${map}
    for (int x : a) ++seen[x];

    // Add up the values that occur an even number of times.
    long long sum = 0;
    for (auto [value, count] : seen)
        ${test}
    std::cout << sum << "\\n";
}
`;

const sorting = (body: string) => `#include <algorithm>
#include <iostream>
#include <vector>

${body}

int main() {
    std::ios::sync_with_stdio(false);
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int& x : a) std::cin >> x;
    sort(a, 0, n);
    for (int x : a) std::cout << x << "\\n";
}
`;

export const EXAMPLES: Example[] = [
  {
    id: 'pairs',
    name: 'Counting pairs: nested loops or a hash map',
    about: 'C++. A better algorithm, with the gap widening as inputs grow.',
    a: {
      language: 'cpp',
      code: `${PAIRS_READ}
    // Try every pair.
    long long pairs = 0;
    for (int i = 0; i < n; ++i)
        for (int j = i + 1; j < n; ++j)
            if (a[i] + a[j] == target) ++pairs;

    std::cout << pairs << "\\n";
}
`,
    },
    b: {
      language: 'cpp',
      code: `${PAIRS_READ}
    // Look up how many earlier values complete each pair.
    long long pairs = 0;
    std::unordered_map<long long, int> seen;
    seen.reserve(n * 2);
    for (long long x : a) {
        if (auto it = seen.find(target - x); it != seen.end()) pairs += it->second;
        ++seen[x];
    }

    std::cout << pairs << "\\n";
}
`,
    },
    cases: [{ name: '20,000 numbers', stdin: '{{n}} 100000\n{{ints n 1 100000}}\n', size: 20000 }],
    scaling: { template: '{{n}} 100000\n{{ints n 1 100000}}\n', sizes: '4000, 8000, 16000, 32000' },
    hunt: { template: '{{n}} 10\n{{ints n 1 9}}\n', min: 1, max: 40 },
  },
  {
    id: 'matrix',
    name: 'Matrix multiply: loop order and the cache',
    about: 'C++. Same work, same result, different memory access.',
    a: {
      language: 'cpp',
      code: matrix(`    for (int i = 0; i < n; ++i)
        for (int j = 0; j < n; ++j)
            for (int k = 0; k < n; ++k)
                c[i * n + j] += a[i * n + k] * b[k * n + j];
`),
    },
    b: {
      language: 'cpp',
      code: matrix(`    // Walk both matrices row by row.
    for (int i = 0; i < n; ++i)
        for (int k = 0; k < n; ++k)
            for (int j = 0; j < n; ++j)
                c[i * n + j] += a[i * n + k] * b[k * n + j];
`),
    },
    cases: [{ name: '400 × 400', stdin: '400\n' }],
    hunt: { template: '{{n}}\n', min: 1, max: 50 },
  },
  {
    id: 'primes',
    name: 'Primes: trial division or a sieve',
    about: 'Python. Replacing arithmetic with slicing.',
    a: {
      language: 'python',
      code: `limit = int(input())

count = 0
for n in range(2, limit + 1):
    d = 2
    while d * d <= n:
        if n % d == 0:
            break
        d += 1
    else:
        count += 1

print(count)
`,
    },
    b: {
      language: 'python',
      code: `limit = int(input())

sieve = bytearray([1]) * (limit + 1)
sieve[0:2] = b"\\0\\0"
for p in range(2, int(limit ** 0.5) + 1):
    if sieve[p]:
        sieve[p * p :: p] = bytes(len(range(p * p, limit + 1, p)))

print(sum(sieve))
`,
    },
    cases: [{ name: 'Up to 60,000', stdin: '60000\n' }],
    scaling: { template: '{{n}}\n', sizes: '20000, 40000, 80000, 160000' },
    hunt: { template: '{{n}}\n', min: 2, max: 500 },
  },
  {
    id: 'collatz',
    name: 'Collatz chains: Python or C++',
    about: 'The same algorithm in two languages.',
    a: {
      language: 'python',
      code: `# Longest Collatz chain below the limit.
limit = int(input())
best = start = 0
for i in range(1, limit):
    n, steps = i, 0
    while n != 1:
        n = 3 * n + 1 if n % 2 else n // 2
        steps += 1
    if steps > best:
        best, start = steps, i
print(start, best)
`,
    },
    b: { language: 'cpp', code: COLLATZ_CPP },
    cases: [{ name: 'Below 30,000', stdin: '30000\n' }],
    hunt: { template: '{{n}}\n', min: 3, max: 500 },
  },
  {
    id: 'unique',
    name: 'Unique values: array search or a Set',
    about: 'JavaScript. A common accidental quadratic.',
    a: {
      language: 'javascript',
      code: `const values = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);

const unique = [];
for (const v of values) {
  if (!unique.includes(v)) unique.push(v);
}
console.log(unique.length);
`,
    },
    b: {
      language: 'javascript',
      code: `const values = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);

console.log(new Set(values).size);
`,
    },
    cases: [{ name: '30,000 numbers', stdin: '{{ints n 1 1000000}}\n', size: 30000 }],
    scaling: { template: '{{ints n 1 1000000}}\n', sizes: '5000, 10000, 20000, 40000' },
    hunt: { template: '{{ints n 1 20}}\n', min: 1, max: 40 },
  },
  {
    id: 'bug',
    name: 'Largest sum: a fast version with a hidden bug',
    about: 'Python. It passes the given input. Find a mismatch shows where it fails.',
    a: {
      language: 'python',
      code: `# Largest sum of consecutive numbers, trying every start.
n = int(input())
a = list(map(int, input().split()))

best = a[0]
for i in range(n):
    total = 0
    for j in range(i, n):
        total += a[j]
        best = max(best, total)
print(best)
`,
    },
    b: {
      language: 'python',
      code: `# The same in one pass. Can you spot the mistake?
n = int(input())
a = list(map(int, input().split()))

best = total = 0
for x in a:
    total = max(0, total + x)
    best = max(best, total)
print(best)
`,
    },
    cases: [{ name: '2,000 numbers', stdin: '{{n}}\n{{ints n -1000 1000}}\n', size: 2000 }],
    scaling: { template: '{{n}}\n{{ints n -1000 1000}}\n', sizes: '500, 1000, 2000, 4000' },
    hunt: { template: '{{n}}\n{{ints n -10 10}}\n', min: 1, max: 20 },
  },
  {
    id: 'tweaks',
    name: 'Three tweaks: which one mattered?',
    about: 'C++. Three changes at once. Explain shows what each one brings.',
    a: { language: 'cpp', code: tweaks('', 'std::map<int, int> seen;', 'if (count % 2 == 0) sum += value;') },
    b: { language: 'cpp', code: tweaks('    std::ios::sync_with_stdio(false);\n', 'std::unordered_map<int, int> seen;', 'if ((count & 1) == 0) sum += value;') },
    cases: [{ name: '100,000 numbers', stdin: '{{n}}\n{{ints n 1 1000000}}\n', size: 100000 }],
    scaling: { template: '{{n}}\n{{ints n 1 1000000}}\n', sizes: '25000, 50000, 100000, 200000' },
    hunt: { template: '{{n}}\n{{ints n 1 9}}\n', min: 1, max: 40 },
  },
  {
    id: 'sorting',
    name: 'Sorting: a quicksort with a weak spot',
    about: 'C++. Fine on random numbers. Worst case shows what sorted ones do to it.',
    a: {
      language: 'cpp',
      code: sorting(`// Merge sort.
void sort(std::vector<int>& a, int lo, int hi) {
    if (hi - lo < 2) return;
    int mid = (lo + hi) / 2;
    sort(a, lo, mid);
    sort(a, mid, hi);
    std::vector<int> both(hi - lo);
    std::merge(a.begin() + lo, a.begin() + mid, a.begin() + mid, a.begin() + hi, both.begin());
    std::copy(both.begin(), both.end(), a.begin() + lo);
}`),
    },
    b: {
      language: 'cpp',
      code: sorting(`// Quicksort around the first value.
void sort(std::vector<int>& a, int lo, int hi) {
    if (hi - lo < 2) return;
    int last = lo;
    for (int i = lo + 1; i < hi; ++i)
        if (a[i] < a[lo]) std::swap(a[++last], a[i]);
    std::swap(a[lo], a[last]);
    sort(a, lo, last);
    sort(a, last + 1, hi);
}`),
    },
    cases: [{ name: '20,000 numbers', stdin: '{{n}}\n{{ints n 1 1000000}}\n', size: 20000 }],
    scaling: { template: '{{n}}\n{{ints n 1 1000000}}\n', sizes: '20000, 40000, 80000, 160000' },
    hunt: { template: '{{n}}\n{{ints n -10 10}}\n', min: 1, max: 40 },
  },
];
