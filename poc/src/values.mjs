// 运行时值模型与值运算。int 用 BigInt、float 用 Number、bool 用 boolean、
// string 用 string，
// 其余值用下面的类表示；运算函数在出错位置抛出 RuntimeError 或 PanicError。

import { Diagnostic, PanicError, RuntimeError } from './diagnostics.mjs';

// 未赋值变量/成员槽位的内部哨兵，不是语言值。
export const UNASSIGNED = Symbol('unassigned');
export const UNIT = Object.freeze({ kind: 'unit' });
export const UNINITIALIZED = Object.freeze({ kind: 'uninitialized' });

export class ListValue {
  constructor(elements) {
    this.elements = elements;
  }
}

export class ObjectValue {
  constructor(classValue) {
    this.classValue = classValue;
    this.members = new Map();
    this.boundMethods = new Map();
  }
}

export class ClassValue {
  constructor(name, params, statements, topNamespace) {
    this.name = name;
    this.params = params;
    this.statements = statements;
    this.topNamespace = topNamespace;
    this.methods = new Map();
    this.memberClasses = new Map();
  }
}

export class FunctionValue {
  constructor({
    name = null,
    params,
    body,
    topNamespace,
    boundSelf = null,
    selfName = null
  }) {
    this.name = name;
    this.params = params;
    this.body = body;
    this.topNamespace = topNamespace;
    this.boundSelf = boundSelf;
    this.selfName = selfName;
  }
}

export class BuiltinFunction {
  constructor(name, arity, impl) {
    this.name = name;
    this.arity = arity;
    this.impl = impl;
  }
}

export class ModuleValue {
  constructor(symbol) {
    this.symbol = symbol;
    this.namespace = null;
    this.exposed = new Map();
    this.initialized = false;
  }
}

export function kindOf(value) {
  if (value === UNIT) return 'unit';
  if (value === UNINITIALIZED) return 'uninitialized';
  switch (typeof value) {
    case 'bigint':
      return 'int';
    case 'number':
      return 'float';
    case 'boolean':
      return 'bool';
    case 'string':
      return 'string';
    default:
      if (value instanceof ListValue) return 'list';
      if (value instanceof ObjectValue) return 'object';
      if (value instanceof ClassValue) return 'class';
      if (value instanceof FunctionValue ||
        value instanceof BuiltinFunction) return 'function';
      if (value instanceof ModuleValue) return 'module';
      throw new Error('unknown runtime value');
  }
}

export function isCallable(value) {
  return value instanceof FunctionValue || value instanceof BuiltinFunction;
}

export function panicUninitialized(loc) {
  throw new PanicError(Diagnostic.panic('uninitialized value', loc));
}

export function failRuntime(loc, message) {
  throw new RuntimeError(Diagnostic.error(message, loc));
}

export function ensureInitialized(value, loc) {
  if (value === UNINITIALIZED) panicUninitialized(loc);
}

export function isTruthy(value, loc) {
  ensureInitialized(value, loc);
  if (value === false || value === UNIT) return false;
  if (typeof value === 'bigint') return value !== 0n;
  if (typeof value === 'number') return value !== 0;
  return true;
}

export function display(value, loc) {
  ensureInitialized(value, loc);
  if (typeof value === 'string') return value;
  if (typeof value === 'bigint' ||
    typeof value === 'number' ||
    typeof value === 'boolean') {
    return String(value);
  }
  if (value === UNIT) return 'unit';
  if (value instanceof ListValue) {
    return `{${value.elements
      .map((element) => display(element, loc))
      .join(', ')}}`;
  }
  if (value instanceof ObjectValue) {
    const name = value.classValue.name;
    return name === null ? '<object>' : `<object ${name}>`;
  }
  if (value instanceof ClassValue) {
    return value.name === null ? '<class>' : `<class ${value.name}>`;
  }
  if (value instanceof FunctionValue ||
    value instanceof BuiltinFunction) return '<function>';
  if (value instanceof ModuleValue) return `<module ${value.symbol.name}>`;
  throw new Error('unknown runtime value');
}

function compareIntFloat(int, float) {
  if (Number.isNaN(float)) return NaN;
  if (float === Infinity) return -1;
  if (float === -Infinity) return 1;
  if (Number.isInteger(float)) {
    const big = BigInt(float);
    return int < big ? -1 : int > big ? 1 : 0;
  }
  // 非整数的有限浮点绝对值小于 2^53，其下取整可以精确转成 BigInt。
  const floor = BigInt(Math.floor(float));
  if (int < floor) return -1;
  if (int > floor) return 1;
  return -1;
}

function compareNumbers(left, right) {
  if (typeof left === 'bigint' && typeof right === 'bigint') {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (typeof left === 'number' && typeof right === 'number') {
    if (Number.isNaN(left) || Number.isNaN(right)) return NaN;
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (typeof left === 'bigint') return compareIntFloat(left, right);
  return -compareIntFloat(right, left);
}

function isNumericKind(kind) {
  return kind === 'int' || kind === 'float';
}

export function equals(left, right, loc) {
  ensureInitialized(left, loc);
  ensureInitialized(right, loc);
  const leftKind = kindOf(left);
  const rightKind = kindOf(right);
  if (isNumericKind(leftKind)) {
    if (!isNumericKind(rightKind)) return false;
    return compareNumbers(left, right) === 0;
  }
  if (leftKind !== rightKind) return false;
  if (leftKind === 'bool' || leftKind === 'string') return left === right;
  if (leftKind === 'unit') return true;
  return left === right;
}

function compareCodePoints(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const x = a[i].codePointAt(0);
    const y = b[i].codePointAt(0);
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

function applyComparison(op, order) {
  switch (op) {
    case '<':
      return order < 0;
    case '<=':
      return order <= 0;
    case '>':
      return order > 0;
    default:
      return order >= 0;
  }
}

export function compare(op, left, right, loc) {
  ensureInitialized(left, loc);
  ensureInitialized(right, loc);
  const leftKind = kindOf(left);
  const rightKind = kindOf(right);
  if (isNumericKind(leftKind) && isNumericKind(rightKind)) {
    const order = compareNumbers(left, right);
    if (Number.isNaN(order)) return false;
    return applyComparison(op, order);
  }
  if (leftKind === 'string' && rightKind === 'string') {
    return applyComparison(op, compareCodePoints(left, right));
  }
  return failRuntime(
    loc,
    `operator '${op}' is not supported for ${leftKind} and ${rightKind}`,
  );
}

function intPow(base, exponent) {
  let result = 1n;
  let factor = BigInt.asIntN(64, base);
  let remaining = exponent;
  while (remaining > 0n) {
    if (remaining & 1n) result = BigInt.asIntN(64, result * factor);
    factor = BigInt.asIntN(64, factor * factor);
    remaining >>= 1n;
  }
  return result;
}

function numericOperands(op, left, right, loc) {
  const leftKind = kindOf(left);
  const rightKind = kindOf(right);
  if (!isNumericKind(leftKind) || !isNumericKind(rightKind)) {
    failRuntime(
      loc,
      `operator '${op}' is not supported for ${leftKind} and ${rightKind}`,
    );
  }
  return leftKind === 'float' || rightKind === 'float';
}

export function binary(op, left, right, loc) {
  ensureInitialized(left, loc);
  ensureInitialized(right, loc);
  const leftKind = kindOf(left);
  const rightKind = kindOf(right);
  switch (op) {
    case '+': {
      if (isNumericKind(leftKind) && isNumericKind(rightKind)) {
        if (leftKind === 'float' ||
          rightKind === 'float') return Number(left) + Number(right);
        return BigInt.asIntN(64, left + right);
      }
      if (leftKind === 'string' && rightKind === 'string') return left + right;
      if (leftKind === 'list' && rightKind === 'list') {
        return new ListValue([...left.elements, ...right.elements]);
      }
      return failRuntime(
        loc,
        `operator '+' is not supported for ${leftKind} and ${rightKind}`,
      );
    }
    case '-': {
      const isFloat = numericOperands(op, left, right, loc);
      return isFloat
        ? Number(left) - Number(right)
        : BigInt.asIntN(64, left - right);
    }
    case '*': {
      const isFloat = numericOperands(op, left, right, loc);
      return isFloat
        ? Number(left) * Number(right)
        : BigInt.asIntN(64, left * right);
    }
    case '/': {
      const isFloat = numericOperands(op, left, right, loc);
      if (!isFloat) {
        if (right === 0n) failRuntime(loc, 'division by zero');
        return BigInt.asIntN(64, left / right);
      }
      const divisor = Number(right);
      if (divisor === 0) failRuntime(loc, 'division by zero');
      return Number(left) / divisor;
    }
    case '%': {
      const isFloat = numericOperands(op, left, right, loc);
      if (!isFloat) {
        if (right === 0n) failRuntime(loc, 'modulo by zero');
        return BigInt.asIntN(64, left % right);
      }
      const divisor = Number(right);
      if (divisor === 0) failRuntime(loc, 'modulo by zero');
      return Number(left) % divisor;
    }
    case '**': {
      if (leftKind === 'int' && rightKind === 'int' &&
        right >= 0n) return intPow(left, right);
      numericOperands(op, left, right, loc);
      return Math.pow(Number(left), Number(right));
    }
    case '<<':
    case '>>': {
      if (leftKind !== 'int' || rightKind !== 'int') {
        return failRuntime(loc, `operator '${op}' requires integer operands`);
      }
      if (right < 0n) return failRuntime(loc, 'negative shift count');
      if (right >= 64n) return 0n;
      return op === '<<'
        ? BigInt.asIntN(64, left << right)
        : BigInt.asIntN(64, left >> right);
    }
    case '&':
    case '|':
    case '^': {
      if (leftKind !== 'int' || rightKind !== 'int') {
        return failRuntime(loc, `operator '${op}' requires integer operands`);
      }
      if (op === '&') return BigInt.asIntN(64, left & right);
      if (op === '|') return BigInt.asIntN(64, left | right);
      return BigInt.asIntN(64, left ^ right);
    }
    default:
      throw new Error(`unexpected binary operator ${op}`);
  }
}

export function unary(op, operand, loc) {
  ensureInitialized(operand, loc);
  const kind = kindOf(operand);
  switch (op) {
    case '!':
      return !isTruthy(operand, loc);
    case '+':
      if (kind === 'int' || kind === 'float') return operand;
      return failRuntime(loc, `operator '+' is not supported for ${kind}`);
    case '-':
      if (kind === 'int') return BigInt.asIntN(64, -operand);
      if (kind === 'float') return -operand;
      return failRuntime(loc, `operator '-' is not supported for ${kind}`);
    case '~':
      if (kind === 'int') return BigInt.asIntN(64, -operand - 1n);
      return failRuntime(loc, `operator '~' is not supported for ${kind}`);
    default:
      throw new Error(`unexpected unary operator ${op}`);
  }
}
