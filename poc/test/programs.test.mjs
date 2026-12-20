import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  expectedStdout,
  parseAnnotations,
  runProgram
} from './support.mjs';

const testDir = import.meta.dirname;
const pocDir = path.join(testDir, '..');
const casesDir = path.join(testDir, 'cases');
const includeDir = path.join(testDir, 'include');

function findPrograms(directory) {
  const programs = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) programs.push(...findPrograms(full));
    else if (entry.name.endsWith('.stm')) programs.push(full);
  }
  return programs.sort();
}

function findModules(directory) {
  const modules = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  if (entries.some((entry) => entry.isFile() && entry.name.endsWith('.stm'))) {
    modules.push(directory);
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      modules.push(...findModules(path.join(directory, entry.name)));
    }
  }
  return modules.sort();
}

for (const directory of findModules(casesDir)) {
  const moduleName = path.relative(casesDir, directory).replaceAll(
    path.sep,
    '/',
  );
  describe(moduleName, () => {
    for (const file of findPrograms(directory)) {
      const name = path.basename(file, '.stm');
      test(name, () => {
        const source = fs.readFileSync(file, 'utf8');
        const annotations = parseAnnotations(source);
        const result = runProgram(file, source, {
          cwd: pocDir,
          includeDirs: [includeDir],
        });
        assert.equal(
          result.stdout,
          expectedStdout(annotations),
          result.stderr,
        );
        if (annotations.errors.length === 0) {
          assert.equal(result.exitCode, 0, result.stderr);
          assert.equal(result.stderr, '');
          return;
        }
        assert.notEqual(result.exitCode, 0, 'expected program to fail');
        for (const content of annotations.errors) {
          assert.ok(
            result.message.includes(content),
            `expected diagnostic to contain ${JSON.stringify(content)}:\n` +
            result.stderr,
          );
        }
      });
    }
  });
}
