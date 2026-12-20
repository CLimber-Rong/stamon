import path from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runCli } from './support.mjs';

const testDir = import.meta.dirname;
const includeDir = path.join(testDir, 'include');
const fixturesDir = path.join(testDir, 'fixtures');
const cliDir = path.join(fixturesDir, 'cli');
const orderDir = path.join(fixturesDir, 'include-order');
const sourceDir = path.join(fixturesDir, 'source-dir');

function cliFile(name) {
  return path.join(cliDir, name);
}

describe('cli', () => {
  test('--include finds println and runs the program', () => {
    const result = runCli(
      ['run', cliFile('ok.stm'), '--include', includeDir],
      fixturesDir,
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, 'ok\n');
    assert.equal(result.stderr, '');
  });

  test('missing println directory reports a missing import', () => {
    const result = runCli(['run', cliFile('ok.stm')], fixturesDir);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /cannot find imported file 'println\.stm'/,
    );
  });

  test('invalid arguments print usage and exit with code 2', () => {
    const invalidArgs = [
      [],
      ['build', cliFile('ok.stm')],
      ['run'],
      ['run', '--include'],
      ['run', cliFile('ok.stm'), '--include'],
      ['run', cliFile('ok.stm'), '--unknown'],
      ['run', cliFile('ok.stm'), cliFile('ok.stm')],
    ];
    for (const args of invalidArgs) {
      const result = runCli(args, fixturesDir);
      assert.equal(result.status, 2, `args: ${args.join(' ')}`);
      assert.match(result.stderr, /^usage: /);
    }
  });

  test('--include searches directories from left to right', () => {
    const entry = path.join(orderDir, 'entry', 'main.stm');
    const first = path.join(orderDir, 'first');
    const second = path.join(orderDir, 'second');
    const forward = runCli(
      ['run', entry, '--include', first, '--include', second],
      orderDir,
    );
    assert.equal(forward.status, 0);
    assert.equal(forward.stdout, 'first\n');
    const backward = runCli(
      ['run', entry, '--include', second, '--include', first],
      orderDir,
    );
    assert.equal(backward.status, 0);
    assert.equal(backward.stdout, 'second\n');
  });

  test('the working directory wins over --include directories', () => {
    const entry = path.join(orderDir, 'entry', 'main.stm');
    const first = path.join(orderDir, 'first');
    const cwd = path.join(orderDir, 'cwd');
    const result = runCli(
      ['run', entry, '--include', first],
      cwd,
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, 'cwd\n');
  });

  test('--include accepts absolute and relative paths', () => {
    const entry = path.join(orderDir, 'entry', 'main.stm');
    const relativeResult = runCli(
      ['run', entry, '--include', 'first'],
      orderDir,
    );
    assert.equal(relativeResult.status, 0);
    assert.equal(relativeResult.stdout, 'first\n');
    const absoluteResult = runCli(
      ['run', entry, '--include', path.join(orderDir, 'first')],
      orderDir,
    );
    assert.equal(absoluteResult.status, 0);
    assert.equal(absoluteResult.stdout, 'first\n');
  });

  test('the imported file directory is not searched by default', () => {
    const entry = path.join(sourceDir, 'entry', 'main.stm');
    const failed = runCli(['run', entry], sourceDir);
    assert.equal(failed.status, 2);
    assert.match(
      failed.stderr,
      /cannot find imported file 'sibling\.stm'/,
    );
    const succeeded = runCli(
      ['run', entry, '--include', path.join(sourceDir, 'entry')],
      sourceDir,
    );
    assert.equal(succeeded.status, 0);
    assert.equal(succeeded.stdout, 'sibling\n');
  });

  test('syntax errors in the first found file are reported directly', () => {
    const entry = path.join(orderDir, 'entry', 'broken-import.stm');
    const first = path.join(orderDir, 'first');
    const second = path.join(orderDir, 'second');
    const result = runCli(
      ['run', entry, '--include', first, '--include', second],
      orderDir,
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, /syntax error/);
    assert.match(result.stderr, /broken\.stm/);
  });

  test('missing imports fail after searching all directories', () => {
    const entry = path.join(orderDir, 'entry', 'missing.stm');
    const first = path.join(orderDir, 'first');
    const result = runCli(
      ['run', entry, '--include', first],
      orderDir,
    );
    assert.equal(result.status, 2);
    assert.match(
      result.stderr,
      /cannot find imported file 'missing\.stm'/,
    );
  });

  test('exit codes distinguish static, runtime, panic and top errors', () => {
    const include = ['--include', includeDir];
    const parseFailure = runCli(
      ['run', cliFile('syntax-error.stm'), ...include],
      fixturesDir,
    );
    assert.equal(parseFailure.status, 2);
    assert.match(parseFailure.stderr, /error: syntax error/);

    const staticFailure = runCli(
      ['run', cliFile('static-error.stm'), ...include],
      fixturesDir,
    );
    assert.equal(staticFailure.status, 2);
    assert.equal(staticFailure.stdout, '');
    assert.match(
      staticFailure.stderr,
      /error: variable 'value' is not definitely assigned/,
    );

    const runtimeFailure = runCli(
      ['run', cliFile('runtime-error.stm'), ...include],
      fixturesDir,
    );
    assert.equal(runtimeFailure.status, 1);
    assert.match(runtimeFailure.stderr, /error: division by zero/);

    const panic = runCli(
      ['run', cliFile('panic.stm'), ...include],
      fixturesDir,
    );
    assert.equal(panic.status, 1);
    assert.match(panic.stderr, /panic: panic reached/);

    const propagatedError = runCli(
      ['run', cliFile('top-level-error.stm'), ...include],
      fixturesDir,
    );
    assert.equal(propagatedError.status, 1);
    assert.match(propagatedError.stderr, /error: bad input/);
  });

  test('unreadable entry file exits with code 2 and a message', () => {
    const result = runCli(['run', path.join(cliDir, 'nope.stm')], fixturesDir);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^cannot read file /);
  });
});
