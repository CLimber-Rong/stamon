import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SourceLocation,
  PanicError,
  RuntimeError
} from '../src/diagnostics.mjs';
import {
  UNINITIALIZED,
  UNIT,
  ListValue,
  ObjectValue,
  ClassValue,
  FunctionValue,
  BuiltinFunction,
  ModuleValue,
  kindOf,
  isCallable,
  isTruthy,
  display,
  equals,
  compare,
  binary,
  unary,
} from '../src/values.mjs';

const loc = new SourceLocation('test.stm', 1, 1, 0);

function runtimeError(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(
      error instanceof RuntimeError,
      `expected RuntimeError, got ${error}`,
    );
    return error.diagnostic.message;
  }
  assert.fail('expected runtime error');
}

function panicError(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof PanicError, `expected PanicError, got ${error}`);
    return error.diagnostic.message;
  }
  assert.fail('expected panic');
}

test.describe('values', () => {
  test('integer arithmetic wraps at 64 bits', () => {
    const max = 9223372036854775807n;
    const min = -9223372036854775807n - 1n;
    assert.equal(binary('+', max, 1n, loc), min);
    assert.equal(binary('-', min, 1n, loc), max);
    assert.equal(binary('/', min, -1n, loc), min);
    assert.equal(binary('%', min, -1n, loc), 0n);
  });

  test('integer division truncates and modulo keeps dividend sign', () => {
    assert.equal(binary('/', -7n, 2n, loc), -3n);
    assert.equal(binary('%', -7n, 2n, loc), -1n);
    assert.equal(binary('%', 7n, -2n, loc), 1n);
  });

  test('mixed numeric operations promote to float', () => {
    assert.equal(binary('+', 1n, 2.5, loc), 3.5);
    assert.equal(binary('/', 7n, 2.0, loc), 3.5);
    assert.equal(binary('%', 7.5, 2n, loc), 1.5);
    assert.equal(binary('-', 1n, 0.5, loc), 0.5);
  });

  test('division and modulo by zero are runtime errors', () => {
    assert.equal(
      runtimeError(() => binary('/', 1n, 0n, loc)),
      'division by zero',
    );
    assert.equal(
      runtimeError(() => binary('/', 1.0, 0.0, loc)),
      'division by zero',
    );
    assert.equal(
      runtimeError(() => binary('%', 1n, 0n, loc)),
      'modulo by zero',
    );
    assert.equal(
      runtimeError(() => binary('%', 1.0, 0.0, loc)),
      'modulo by zero',
    );
  });

  test('shifts and bitwise operations', () => {
    assert.equal(binary('<<', 1n, 3n, loc), 8n);
    assert.equal(binary('>>', -8n, 1n, loc), -4n);
    assert.equal(binary('<<', 1n, 64n, loc), 0n);
    assert.equal(binary('>>', 1n, 64n, loc), 0n);
    assert.equal(
      runtimeError(() => binary('<<', 1n, -1n, loc)),
      'negative shift count',
    );
    assert.equal(binary('&', 0b1100n, 0b1010n, loc), 8n);
    assert.equal(binary('|', 0b1100n, 0b1010n, loc), 14n);
    assert.equal(binary('^', 0b1100n, 0b1010n, loc), 6n);
    assert.equal(unary('~', 0n, loc), -1n);
    assert.equal(unary('~', 5n, loc), -6n);
    runtimeError(() => binary('&', 1n, 1.0, loc));
  });

  test('power result type and wrapping', () => {
    assert.equal(binary('**', 2n, 10n, loc), 1024n);
    assert.equal(binary('**', 2n, -1n, loc), 0.5);
    assert.equal(binary('**', 2.0, 3n, loc), 8);
    assert.equal(binary('**', 2n, 63n, loc), -9223372036854775808n);
  });

  test('string and list concatenation and comparison', () => {
    assert.equal(binary('+', 'a', 'b', loc), 'ab');
    const list = binary('+', new ListValue([1n]), new ListValue([2n]), loc);
    assert.deepEqual(list.elements, [1n, 2n]);
    assert.equal(compare('<', 'ab', 'b', loc), true);
    assert.equal(compare('>', '\u{10000}', '\uFFFF', loc), true);
    assert.equal(
      runtimeError(() => binary('+', 'a', 1n, loc)),
      "operator '+' is not supported for string and int",
    );
    assert.equal(
      runtimeError(
        () => compare('<', new ListValue([]), new ListValue([]), loc),
      ),
      "operator '<' is not supported for list and list",
    );
  });

  test('equality uses kind and reference identity', () => {
    assert.equal(equals(1n, 1.0, loc), true);
    assert.equal(equals(1n, true, loc), false);
    assert.equal(equals(UNIT, UNIT, loc), true);
    const list = new ListValue([]);
    assert.equal(equals(list, list, loc), true);
    assert.equal(equals(new ListValue([]), new ListValue([]), loc), false);
    const classValue = new ClassValue('C', [], [], null);
    const object = new ObjectValue(classValue);
    assert.equal(equals(object, object, loc), true);
    assert.equal(equals(object, new ObjectValue(classValue), loc), false);
  });

  test('truthiness rules', () => {
    for (
      const value of [false, UNIT, 0n, 0, -0]
    ) assert.equal(isTruthy(value, loc), false);
    for (const value of [
      true,
      1n,
      1,
      '',
      new ListValue([]),
      new ObjectValue(new ClassValue('C', [], [], null)),
    ]) {
      assert.equal(isTruthy(value, loc), true);
    }
  });

  test('operations on uninitialized values panic', () => {
    assert.equal(kindOf(UNINITIALIZED), 'uninitialized');
    assert.equal(
      panicError(() => isTruthy(UNINITIALIZED, loc)),
      'uninitialized value',
    );
    assert.equal(
      panicError(() => display(UNINITIALIZED, loc)),
      'uninitialized value',
    );
    assert.equal(
      panicError(() => binary('+', UNINITIALIZED, 1n, loc)),
      'uninitialized value',
    );
    assert.equal(
      panicError(() => equals(UNINITIALIZED, UNINITIALIZED, loc)),
      'uninitialized value',
    );
  });

  test('display rules', () => {
    assert.equal(display('hi', loc), 'hi');
    assert.equal(display(42n, loc), '42');
    assert.equal(display(true, loc), 'true');
    assert.equal(display(UNIT, loc), 'unit');
    assert.equal(display(new ListValue([1n, 'a']), loc), '{1, a}');
    const classValue = new ClassValue('C', [], [], null);
    assert.equal(display(new ObjectValue(classValue), loc), '<object C>');
    assert.equal(display(classValue, loc), '<class C>');
    assert.equal(
      display(
        new FunctionValue({ params: [], body: null, topNamespace: null }),
        loc,
      ),
      '<function>',
    );
    assert.equal(
      display(new BuiltinFunction('print', 0, () => UNIT), loc),
      '<function>',
    );
    const moduleValue = new ModuleValue({ name: 'm' });
    assert.equal(display(moduleValue, loc), '<module m>');
  });

  test('callable value checks', () => {
    assert.equal(
      isCallable(
        new FunctionValue({ params: [], body: null, topNamespace: null }),
      ),
      true,
    );
    assert.equal(isCallable(new BuiltinFunction('print', 0, () => UNIT)), true);
    assert.equal(isCallable(1n), false);
  });
});
