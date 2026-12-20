import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Runtime } from '../src/runtime.mjs';
import { analyzeProgramSource, runFile } from './support.mjs';

const fixturesDir = path.join(import.meta.dirname, 'fixtures');
const includeDir = path.join(import.meta.dirname, 'include');

function fixture(relative) {
  return path.join(fixturesDir, relative);
}

describe('analyzer', () => {
  test('native dispatches by name and returns the host result', () => {
    const file = fixture('api/native-dispatch.stm');
    const output = [];
    let received;
    const source = fs.readFileSync(file, 'utf8');
    const program = analyzeProgramSource(file, source, {
      cwd: fixturesDir,
      includeDirs: [includeDir],
    });
    new Runtime(program, {
      writeOut: (text) => output.push(text),
      nativeCalls: new Map([
        ['sum', (args) => {
          received = args;
          return args[0] + args[1];
        }],
      ]),
    }).run();
    assert.deepEqual(received, [2n, 3n]);
    assert.equal(output.join(''), '5\n');
  });

  test('class imports record single and multiple imports', () => {
    const file = fixture('api/class-import-static.stm');
    const info = analyzeProgramSource(file, fs.readFileSync(file, 'utf8'));
    const client = info.entry.ast.body.find(
      (stmt) => stmt.kind === 'ClassDecl' && stmt.name === 'Client',
    );
    const [single, multiple] = client.body.body.body;
    assert.equal(single.target.kind, 'classImport');
    assert.deepEqual(single.target.path, ['env', 'cfg']);
    assert.equal(single.target.memberName, 'cfg');
    assert.equal(single.target.module.rootModule.name, 'env');
    assert.deepEqual(
      single.target.module.initChain.map((module) => module.name),
      ['env'],
    );
    assert.equal(multiple.target.kind, 'classFrom');
    assert.deepEqual(multiple.target.names, ['timeout']);
  });

  test('class imports leave non-module roots unresolved statically', () => {
    const file = fixture('api/class-import-dynamic.stm');
    const info = analyzeProgramSource(file, fs.readFileSync(file, 'utf8'));
    const c = info.entry.ast.body.find(
      (stmt) => stmt.kind === 'ClassDecl' && stmt.name === 'C',
    );
    assert.equal(c.body.body.body[0].target.module, null);
  });

  test('default native print writes to the host output channel', () => {
    const result = runFile(fixture('api/ok.stm'), {
      cwd: fixturesDir,
      includeDirs: [includeDir],
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, 'ok\n');
    assert.equal(result.stderr, '');
  });
});
