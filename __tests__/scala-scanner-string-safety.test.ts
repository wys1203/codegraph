import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

describe('Scala external scanner string safety', () => {
  it('does not use unbounded string-processing functions', () => {
    const scanner = readFileSync(
      join(__dirname, '..', 'codegraph-kernel', 'grammars', 'scala', 'scanner.c'),
      'utf8'
    );

    expect(scanner).not.toMatch(/\b(?:strcat|strcpy|sprintf)\s*\(/);
  });
});
