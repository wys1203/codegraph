/**
 * The Scala external scanner's DEBUG log of valid symbols (#1, #2).
 *
 * Upstream built that line with strcat into a 1024-byte stack buffer. The
 * token list fits in 1024 bytes today, so the overflow only shows once the
 * list outgrows the buffer; the behavior test below shrinks the buffer to
 * get there, in a copy of scanner.c.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, describe, expect, it } from 'vitest';

const SCALA_DIR = path.join(__dirname, '..', 'codegraph-kernel', 'grammars', 'scala');
const SCANNER = path.join(SCALA_DIR, 'scanner.c');
const HARNESS = path.join(__dirname, 'fixtures', 'scala-scanner-debug', 'harness.c');
const LOG_PREFIX = 'entering tree_sitter_scala_external_scanner_scan valid symbols: ';
const DEBUG_BUFFER = /char debug_str\[(\d+)\]/g;

/** Comments, string and character literals become spaces; newlines stay. */
function blankCommentsAndLiterals(source: string): string {
  let out = '';
  let i = 0;
  const blank = (text: string) => text.replace(/[^\n]/g, ' ');
  while (i < source.length) {
    const two = source.slice(i, i + 2);
    let end: number;
    if (two === '//') {
      end = source.indexOf('\n', i);
      if (end === -1) end = source.length;
    } else if (two === '/*') {
      end = source.indexOf('*/', i + 2);
      end = end === -1 ? source.length : end + 2;
    } else if (source[i] === '"' || source[i] === "'") {
      const quote = source[i];
      end = i + 1;
      while (end < source.length && source[end] !== quote && source[end] !== '\n') {
        end += source[end] === '\\' ? 2 : 1;
      }
      end = Math.min(end + 1, source.length);
    } else {
      out += source[i++];
      continue;
    }
    out += blank(source.slice(i, end));
    i = end;
  }
  return out;
}

/** `line: name` for each call to a string function that takes no capacity. */
function unboundedStringCalls(source: string): string[] {
  const code = blankCommentsAndLiterals(source);
  const calls: string[] = [];
  for (const match of code.matchAll(/\b(strcat|strncat|strcpy|v?sprintf)\s*\(/g)) {
    const line = code.slice(0, match.index).split('\n').length;
    calls.push(`${line}: ${match[1]}`);
  }
  return calls;
}

// A lint guard, not a behavior test: it reads the source, so it runs on every
// platform, including the ones the AddressSanitizer test below skips.
describe('Scala scanner lint guard: no unbounded string functions', () => {
  it('finds none in scanner.c', () => {
    expect(unboundedStringCalls(fs.readFileSync(SCANNER, 'utf8'))).toEqual([]);
  });

  it('ignores names in comments and literals, and catches strncat', () => {
    const source = [
      '// strcat(a, b) once built this line',
      '/* sprintf(buf, "%s", s); */',
      'LOG("strcpy(%s)", "strcat(");',
      "char c = '(';",
      'strncat(buf, name, 3);',
      'snprintf(buf, n, "%s", s); vsnprintf(buf, n, f, ap); my_strcat(a, b);',
      'vsprintf (buf, f, ap);',
    ].join('\n');
    expect(unboundedStringCalls(source)).toEqual(['5: strncat', '7: vsprintf']);
  });
});

const ASAN_ENV = { ...process.env, ASAN_OPTIONS: 'detect_leaks=0', MallocNanoZone: '0' };
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-scala-asan-'));
afterAll(() => fs.rmSync(workDir, { recursive: true, force: true }));

/** A C compiler whose AddressSanitizer catches a stack overflow here, or why there is none. */
function findAsanCompiler(): { cc?: string; reason: string } {
  if (process.platform === 'win32') return { reason: 'not run on Windows' };
  const probe = path.join(workDir, 'probe.c');
  fs.writeFileSync(probe, '#include <string.h>\nint main(int c, char **v) { char b[4]; strcpy(b, v[0]); return b[0]; }\n');
  const candidates = [process.env.CC, 'clang', 'cc', 'gcc'].filter((cc): cc is string => !!cc);
  for (const cc of candidates) {
    const exe = path.join(workDir, 'probe');
    const built = spawnSync(cc, ['-fsanitize=address', '-o', exe, probe], { encoding: 'utf8' });
    if (built.status !== 0) continue;
    const run = spawnSync(exe, [], { encoding: 'utf8', env: ASAN_ENV, timeout: 30_000 });
    if (run.status !== 0 && run.stderr.includes('AddressSanitizer')) return { cc, reason: '' };
  }
  return { reason: `no AddressSanitizer build from ${candidates.join(', ')}` };
}

const asan = findAsanCompiler();
const scannerSource = fs.readFileSync(SCANNER, 'utf8');
const shippedSize = Number([...scannerSource.matchAll(DEBUG_BUFFER)].map((m) => m[1])[0]);

describe.skipIf(!asan.cc)(
  `Scala scanner DEBUG log under AddressSanitizer${asan.cc ? '' : ` (skipped: ${asan.reason})`}`,
  () => {
    it('has one debug buffer to resize', () => {
      expect([...scannerSource.matchAll(DEBUG_BUFFER)]).toHaveLength(1);
    });

    // Room for the prefix alone, two sizes the token list overflows, and the
    // shipped size.
    it.each([LOG_PREFIX.length + 1, 128, 256, shippedSize])(
      'writes a bounded, terminated line with a %i-byte buffer',
      (size) => {
        const dir = path.join(workDir, `buffer-${size}`);
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'scanner.c'), scannerSource.replace(DEBUG_BUFFER, `char debug_str[${size}]`));
        fs.copyFileSync(HARNESS, path.join(dir, 'harness.c'));
        const exe = path.join(dir, 'harness');
        const built = spawnSync(
          asan.cc!,
          ['-DDEBUG', '-g', '-O0', '-fsanitize=address', '-fno-omit-frame-pointer', '-w', '-I', SCALA_DIR, '-o', exe, path.join(dir, 'harness.c')],
          { encoding: 'utf8' },
        );
        expect(built.status, built.stderr).toBe(0);

        const run = spawnSync(exe, [], { encoding: 'utf8', env: ASAN_ENV, timeout: 30_000 });
        expect(run.stderr).not.toContain('AddressSanitizer');
        expect(run.status, run.stderr).toBe(0);

        const tokens = run.stdout.split('\n').filter(Boolean);
        expect(tokens.length).toBeGreaterThan(0);
        const fullLine = LOG_PREFIX + tokens.map((token) => `${token}, `).join('');
        const lines = run.stderr.split('\n');
        const logged = lines.filter((line) => line.startsWith(LOG_PREFIX));
        // What fits before the terminating NUL, then a newline: the next log
        // starts a line of its own instead of running on after a cut.
        expect(logged).toEqual([fullLine.slice(0, size - 1)]);
        expect(lines).toContain('harness: done');
      },
      60_000,
    );
  },
);
