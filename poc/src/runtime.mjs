// 运行时：按语句顺序执行已分析的程序，维护值、帧、模块与文件命名空间。

import { Diagnostic, PanicError, TopLevelError } from './diagnostics.mjs';
import {
  UNASSIGNED,
  UNIT,
  UNINITIALIZED,
  ListValue,
  ObjectValue,
  ClassValue,
  FunctionValue,
  BuiltinFunction,
  ModuleValue,
  kindOf,
  isCallable,
  panicUninitialized,
  failRuntime,
  ensureInitialized,
  isTruthy,
  display,
  equals,
  compare,
  binary,
  unary,
} from './values.mjs';

// 内部信号：控制流与 ? 传播，不对应语言值。
class PropagationSignal {
  constructor(value, loc) {
    this.value = value;
    this.loc = loc;
  }
}

class ReturnSignal {
  constructor(value) {
    this.value = value;
  }
}

class BreakSignal {}

class ContinueSignal {}

// 未初始化值上的 @is_error/@error 内置成员。
const UNINITIALIZED_IS_ERROR = new BuiltinFunction('@is_error', 0, () => true);
const UNINITIALIZED_ERROR = new BuiltinFunction(
  '@error',
  0,
  () => 'uninitialized value');

// 顶层命名空间：自身绑定加上引入的文件命名空间。
class Namespace {
  constructor(parent = null) {
    this.bindings = new Map();
    this.fileUnits = [];
    this.parent = parent;
  }

  findLocalOwner(name, seen = new Set()) {
    if (seen.has(this)) return null;
    seen.add(this);
    if (this.bindings.has(name)) return {
      namespace: this,
      value: this.bindings.get(name)
    };
    for (const unit of this.fileUnits) {
      const found = unit.findLocalOwner(name, seen);
      if (found) return found;
    }
    return null;
  }

  findOwner(name) {
    return this.findLocalOwner(name) ?? this.parent?.findOwner(name) ?? null;
  }
}

// 执行帧：局部作用域栈、self、类初始化上下文与顶层命名空间。
class Frame {
  constructor(kind, topNamespace, options = {}) {
    this.kind = kind;
    this.topNamespace = topNamespace;
    this.self = options.self ?? null;
    this.classValue = options.classValue ?? null;
    this.locals = [];
  }

  pushScope() {
    const scope = new Map();
    this.locals.push(scope);
    return scope;
  }

  popScope() {
    this.locals.pop();
  }

  declare(name, value) {
    if (this.kind === 'top' && this.locals.length === 0) {
      this.topNamespace.bindings.set(name, value);
      return;
    }
    this.locals[this.locals.length - 1].set(name, value);
  }
}

export class Runtime {
  constructor(programInfo, io = { writeOut: (s) => process.stdout.write(s) }) {
    this.programInfo = programInfo;
    this.io = io;
    this.writeOut = io.writeOut ?? ((text) => process.stdout.write(text));
    this.moduleValues = new Map();
    this.fileNamespaces = new Map();
    this.globalNamespace = null;
    const nativeCalls = io.nativeCalls instanceof Map
      ? io.nativeCalls
      : new Map(Object.entries(io.nativeCalls ?? {}));
    this.nativeCalls = new Map(nativeCalls);
    if (!this.nativeCalls.has('print')) {
      this.nativeCalls.set('print', (args, loc) => {
        const parts = args.map((arg) => display(arg, loc));
        this.writeOut(parts.join(' ') + '\n');
        return UNIT;
      });
    }
  }

  run() {
    const statements = this.programInfo.entry.ast.body;
    const namespace = new Namespace();
    this.globalNamespace = namespace;
    this.fileNamespaces.set(this.programInfo.entry.key, namespace);
    this.prepareTopNamespace(namespace, statements);
    this.executeTopStatements(namespace, statements);
  }

  prepareTopNamespace(namespace, statements) {
    for (const stmt of statements) {
      if (stmt.kind === 'FuncDecl') {
        namespace.bindings.set(stmt.name, new FunctionValue({
          name: stmt.name,
          params: stmt.body.params,
          body: stmt.body,
          topNamespace: namespace,
          selfName: stmt.name,
        }));
      } else if (stmt.kind === 'ClassDecl') {
        namespace.bindings.set(
          stmt.name,
          this.createClassValue(stmt.name, stmt.body, namespace),
        );
      }
    }
  }

  executeTopStatements(namespace, statements) {
    const frame = new Frame('top', namespace);
    try {
      for (const stmt of statements) this.executeTopStatement(stmt, frame);
    } catch (signal) {
      if (signal instanceof PropagationSignal) throw this.topLevelError(
        signal.value,
        signal.loc,
      );
      throw signal;
    }
  }

  topLevelError(value, loc) {
    return new TopLevelError(
      Diagnostic.error(this.errorMessage(value, loc), loc),
    );
  }

  errorMessage(value, loc) {
    const member = this.lookupErrorMember(value, '@error');
    if (member.found &&
      member.value !== UNASSIGNED &&
      isCallable(member.value)) {
      return display(this.callValue(member.value, [], loc), loc);
    }
    return display(value, loc);
  }

  executeTopStatement(stmt, frame) {
    switch (stmt.kind) {
      case 'Import':
        this.executeTopImport(stmt, frame.topNamespace);
        return;
      case 'ModuleDecl':
      case 'ModuleExpr':
      case 'FuncDecl':
      case 'ClassDecl':
        return;
      default:
        this.executeStatement(stmt, frame);
    }
  }

  executeTopImport(stmt, namespace) {
    const target = stmt.target;
    if (target.kind === 'file') {
      const fileNamespace = this.initializeFile(target.file, namespace);
      if (!namespace.fileUnits.includes(
        fileNamespace,
      )) namespace.fileUnits.push(fileNamespace);
      return;
    }
    this.initializeModuleChain(target.initChain);
    this.applyExposures(target.exposures);
    namespace.bindings.set(
      target.bindName,
      this.moduleValue(target.bindingModule),
    );
  }

  initializeFile(fileRecord, parentNamespace) {
    const existing = this.fileNamespaces.get(fileRecord.key);
    if (existing) return existing;
    const namespace = new Namespace(parentNamespace);
    this.fileNamespaces.set(fileRecord.key, namespace);
    const statements = fileRecord.ast.body;
    this.prepareTopNamespace(namespace, statements);
    this.executeTopStatements(namespace, statements);
    return namespace;
  }

  moduleValue(symbol) {
    let value = this.moduleValues.get(symbol);
    if (!value) {
      value = new ModuleValue(symbol);
      this.moduleValues.set(symbol, value);
    }
    return value;
  }

  initializeModuleChain(chain) {
    for (const symbol of chain) this.initializeModule(symbol);
  }

  initializeModule(symbol) {
    const value = this.moduleValue(symbol);
    if (value.initialized) return value;
    value.initialized = true;
    const parent = symbol.parent
      ? this.moduleValue(symbol.parent).namespace
      : this.fileNamespaces.get(symbol.fileKey) ?? this.globalNamespace;
    const namespace = new Namespace(parent);
    value.namespace = namespace;
    const statements = symbol.body?.body ?? [];
    this.prepareTopNamespace(namespace, statements);
    this.executeTopStatements(namespace, statements);
    return value;
  }

  applyExposures(exposures) {
    for (const exposure of exposures) {
      this.moduleValue(exposure.parent).exposed.set(
        exposure.name,
        this.moduleValue(exposure.module),
      );
    }
  }

  executeStatement(stmt, frame) {
    switch (stmt.kind) {
      case 'ExprStmt':
        this.evaluateExpression(stmt.expression, frame);
        return;
      case 'VarDecl':
        for (const item of stmt.items) {
          const value = item.init ?
            this.evaluateExpression(item.init, frame) :
            UNASSIGNED;
          frame.declare(item.name, value);
        }
        return;
      case 'FuncDecl':
        if (frame.kind === 'top' && frame.locals.length === 0) return;
        frame.declare(stmt.name, new FunctionValue({
          name: stmt.name,
          params: stmt.body.params,
          body: stmt.body,
          topNamespace: frame.topNamespace,
          selfName: stmt.name,
        }));
        return;
      case 'ClassDecl':
        if (frame.kind === 'top' && frame.locals.length === 0) return;
        frame.declare(
          stmt.name,
          this.createClassValue(stmt.name, stmt.body, frame.topNamespace),
        );
        return;
      case 'IfStmt':
        this.executeIf(stmt, frame);
        return;
      case 'WhileStmt':
        this.executeWhile(stmt, frame);
        return;
      case 'ForStmt':
        this.executeFor(stmt, frame);
        return;
      case 'BreakStmt':
        throw new BreakSignal();
      case 'ContinueStmt':
        throw new ContinueSignal();
      case 'PanicStmt':
        throw new PanicError(Diagnostic.panic('panic reached', stmt.loc));
      case 'ReturnStmt': {
        const value = stmt.value ?
          this.evaluateExpression(stmt.value, frame) :
          UNIT;
        throw new ReturnSignal(value);
      }
      case 'EmptyStmt':
        return;
      default:
        throw new Error(`unexpected statement ${stmt.kind}`);
    }
  }

  executeIf(stmt, frame) {
    if (isTruthy(
      this.evaluateExpression(stmt.condition, frame),
      stmt.condition.loc,
    )) {
      this.executeScopedBlock(stmt.consequent, frame);
      return;
    }
    for (const elif of stmt.elifs) {
      if (isTruthy(
        this.evaluateExpression(elif.condition, frame),
        elif.condition.loc,
      )) {
        this.executeScopedBlock(elif.block, frame);
        return;
      }
    }
    if (stmt.alternate) this.executeScopedBlock(stmt.alternate, frame);
  }

  executeScopedBlock(block, frame) {
    frame.pushScope();
    try {
      this.executeBlockContents(block, frame);
    } finally {
      frame.popScope();
    }
  }

  executeBlockContents(block, frame) {
    if (block.kind === 'MultiStmtBlock') {
      for (const stmt of block.body) this.executeStatement(stmt, frame);
    } else {
      this.executeStatement(block.stmt, frame);
    }
  }

  executeWhile(stmt, frame) {
    for (;;) {
      const condition = this.evaluateExpression(stmt.condition, frame);
      if (!isTruthy(condition, stmt.condition.loc)) return;
      frame.pushScope();
      try {
        this.executeBlockContents(stmt.body, frame);
      } catch (signal) {
        if (signal instanceof BreakSignal) return;
        if (!(signal instanceof ContinueSignal)) throw signal;
      } finally {
        frame.popScope();
      }
    }
  }

  executeFor(stmt, frame) {
    const iterables = stmt.items.map(
      (item) => this.evaluateExpression(item, frame),
    );
    for (const iterable of iterables) {
      if (this.iterateObject(stmt, frame, iterable)) return;
    }
  }

  iterateObject(stmt, frame, iterable) {
    if (iterable === UNINITIALIZED) panicUninitialized(stmt.loc);
    if (iterable instanceof ListValue) {
      for (const element of [...iterable.elements]) {
        if (this.runForIteration(stmt, frame, element)) return true;
      }
      return false;
    }
    if (typeof iterable === 'string') failRuntime(
      stmt.loc,
      'string is not iterable',
    );
    if (!(iterable instanceof ObjectValue)) {
      failRuntime(
        stmt.loc,
        `value of kind '${kindOf(iterable)}' is not iterable`,
      );
    }
    const iterFunction = this.requireCallableMember(iterable, '@iter', stmt.loc);
    const iterator = this.callValue(iterFunction, [], stmt.loc);
    if (iterator === UNINITIALIZED) panicUninitialized(stmt.loc);
    const nextFunction = this.requireCallableMember(iterator, '@next', stmt.loc);
    for (;;) {
      const item = this.callValue(nextFunction, [], stmt.loc);
      if (this.isErrorValue(item, stmt.loc)) return false;
      if (this.runForIteration(stmt, frame, item)) return true;
    }
  }

  runForIteration(stmt, frame, value) {
    const scope = frame.pushScope();
    try {
      scope.set(stmt.name, value);
      this.executeBlockContents(stmt.body, frame);
    } catch (signal) {
      if (signal instanceof BreakSignal) return true;
      if (signal instanceof ContinueSignal) return false;
      throw signal;
    } finally {
      frame.popScope();
    }
    return false;
  }

  createClassValue(name, classBody, topNamespace) {
    const statements = classBody.body.kind === 'ClassBlock' ?
      classBody.body.body :
      [classBody.body.stmt];
    const classValue = new ClassValue(
      name,
      classBody.params,
      statements,
      topNamespace,
    );
    for (const stmt of statements) {
      if (stmt.kind === 'FuncDecl') {
        classValue.methods.set(stmt.name, new FunctionValue({
          name: stmt.name,
          params: stmt.body.params,
          body: stmt.body,
          topNamespace,
        }));
      } else if (stmt.kind === 'ClassDecl') {
        classValue.memberClasses.set(
          stmt.name,
          this.createClassValue(stmt.name, stmt.body, topNamespace),
        );
      }
    }
    return classValue;
  }

  construct(classValue, args, loc) {
    if (args.length !== classValue.params.length) {
      const label = classValue.name === null ?
        'anonymous class' :
        `class '${classValue.name}'`;
      failRuntime(
        loc,
        `${label} expects ${classValue.params.length} argument(s), got ${
          args.length
        }`,
      );
    }
    const instance = new ObjectValue(classValue);
    const frame = new Frame('class', classValue.topNamespace, {
      self: instance,
      classValue
    });
    const paramScope = frame.pushScope();
    classValue.params.forEach((param, index) => {
      if (param.isDef) instance.members.set(param.name, args[index]);
      else paramScope.set(param.name, args[index]);
    });
    try {
      for (const stmt of classValue.statements) this.executeClassStatement(
        stmt,
        frame,
        instance,
      );
    } catch (signal) {
      if (signal instanceof ReturnSignal) return instance;
      if (signal instanceof PropagationSignal) return signal.value;
      throw signal;
    }
    return instance;
  }

  executeClassStatement(stmt, frame, instance) {
    switch (stmt.kind) {
      case 'VarDecl':
        for (const item of stmt.items) {
          const value = item.init ?
            this.evaluateExpression(item.init, frame) :
            UNASSIGNED;
          instance.members.set(item.name, value);
        }
        return;
      case 'FuncDecl':
      case 'ClassDecl':
        return;
      case 'InitBlock':
        this.executeScopedBlock(stmt.body, frame);
        return;
      case 'ClassImportSingle':
        this.executeClassImportSingle(stmt, frame, instance);
        return;
      case 'ClassImportMultiple':
        this.executeClassImportMultiple(stmt, frame, instance);
        return;
      default:
        this.executeStatement(stmt, frame);
    }
  }

  resolveClassImportPath(names, frame, loc, rootModule) {
    const value = rootModule
      ? this.moduleValue(rootModule)
      : this.readIdentifier(names[0], frame, loc);
    return this.resolveClassImportTail(value, names, loc);
  }

  resolveClassImportTail(value, names, loc) {
    for (let i = 1; i < names.length; i += 1) {
      value = this.getMember(value, names[i], loc);
    }
    return value;
  }

  resolveClassImportTarget(stmt, frame) {
    const target = stmt.target;
    const module = target.module;
    if (module) {
      this.initializeModuleChain(module.initChain);
      this.applyExposures(module.exposures);
    }
    if (module?.rootModule) {
      return this.resolveClassImportPath(
        target.path,
        frame,
        stmt.loc,
        module.rootModule,
      );
    }
    if (target.isGlobal) {
      const root = this.readGlobalIdentifier(target.path[0], stmt.loc);
      return this.resolveClassImportTail(root, target.path, stmt.loc);
    }
    return this.resolveClassImportPath(target.path, frame, stmt.loc, null);
  }

  executeClassImportSingle(stmt, frame, instance) {
    const target = stmt.target;
    const value = this.resolveClassImportTarget(stmt, frame);
    if (value === UNINITIALIZED) panicUninitialized(stmt.loc);
    const label = target.path.join('.');
    if (value instanceof ModuleValue) failRuntime(
      stmt.loc,
      `module '${label}' cannot be imported`,
    );
    if (!(value instanceof ObjectValue)) failRuntime(
      stmt.loc,
      `'${label}' is not an instance object`,
    );
    instance.members.set(target.memberName, value);
  }

  executeClassImportMultiple(stmt, frame, instance) {
    const target = stmt.target;
    const source = this.resolveClassImportTarget(stmt, frame);
    if (source === UNINITIALIZED) panicUninitialized(stmt.loc);
    const label = target.path.join('.');
    if (source instanceof ModuleValue) failRuntime(
      stmt.loc,
      `cannot import from module '${label}'`,
    );
    if (!(source instanceof ObjectValue)) failRuntime(
      stmt.loc,
      `'${label}' is not an instance object`,
    );
    for (const name of target.names) {
      const member = this.lookupObjectMember(source, name);
      if (!member.found) failRuntime(
        stmt.loc,
        `member '${name}' does not exist`,
      );
      if (member.value === UNASSIGNED) failRuntime(
        stmt.loc,
        `member '${name}' is used before assignment`,
      );
      if (member.value instanceof ModuleValue) failRuntime(
        stmt.loc,
        `module '${name}' cannot be imported`,
      );
      instance.members.set(name, member.value);
    }
  }

  requireSelf(frame, loc) {
    if (frame.self === null) return failRuntime(
      loc,
      "'self' is not available here",
    );
    return frame.self;
  }

  readIdentifier(name, frame, loc) {
    for (let i = frame.locals.length - 1; i >= 0; i -= 1) {
      const scope = frame.locals[i];
      if (!scope.has(name)) continue;
      const value = scope.get(name);
      if (value === UNASSIGNED) failRuntime(
        loc,
        `variable '${name}' is used before assignment`,
      );
      return value;
    }
    if (frame.kind === 'class') {
      const instance = frame.self;
      if (instance.members.has(name)) {
        const value = instance.members.get(name);
        if (value === UNASSIGNED) failRuntime(
          loc,
          `member '${name}' is used before assignment`,
        );
        return value;
      }
      if (frame.classValue.methods.has(name)) return this.boundMethod(
        instance,
        name,
      );
      if (frame.classValue.memberClasses.has(name)) return frame.classValue
        .memberClasses.get(name);
    }
    const owner = frame.topNamespace.findOwner(name);
    if (owner) {
      if (owner.value === UNASSIGNED) failRuntime(
        loc,
        `variable '${name}' is used before assignment`,
      );
      return owner.value;
    }
    return failRuntime(loc, `undefined name '${name}'`);
  }

  readGlobalIdentifier(name, loc) {
    const owner = this.globalNamespace.findOwner(name);
    if (!owner) return failRuntime(loc, `undefined name '${name}'`);
    if (owner.value === UNASSIGNED) failRuntime(
      loc,
      `variable '${name}' is used before assignment`,
    );
    return owner.value;
  }

  resolveTargetIdentifier(name, frame, loc) {
    for (let i = frame.locals.length - 1; i >= 0; i -= 1) {
      const scope = frame.locals[i];
      if (scope.has(name)) return { kind: 'variable', map: scope, name, loc };
    }
    if (frame.kind === 'class') {
      const instance = frame.self;
      if (instance.members.has(name)
        || frame.classValue.methods.has(name)
        || frame.classValue.memberClasses.has(name)) {
        return { kind: 'member', container: instance, name, loc };
      }
    }
    const owner = frame.topNamespace.findOwner(name);
    if (owner) return {
      kind: 'variable',
      map: owner.namespace.bindings,
      name,
      loc
    };
    return failRuntime(loc, `undefined name '${name}'`);
  }

  evaluateTarget(node, frame) {
    switch (node.kind) {
      case 'Identifier':
        return this.resolveTargetIdentifier(node.name, frame, node.loc);
      case 'Self':
        return {
          kind: 'self',
          value: this.requireSelf(frame, node.loc),
          loc: node.loc
        };
      case 'MemberAccess': {
        if (node.object?.kind === 'GlobalRoot') {
          const owner = this.globalNamespace.findOwner(node.name);
          if (!owner) return failRuntime(
            node.loc,
            `undefined name '${node.name}'`,
          );
          return {
            kind: 'variable',
            map: owner.namespace.bindings,
            name: node.name,
            loc: node.loc
          };
        }
        const container = node.object === null
          ? this.requireSelf(frame, node.loc)
          : this.readReference(
            this.evaluateTarget(node.object, frame),
            node.loc,
          );
        return { kind: 'member', container, name: node.name, loc: node.loc };
      }
      case 'IndexAccess': {
        const container = node.object === null
          ? this.requireSelf(frame, node.loc)
          : this.readReference(
            this.evaluateTarget(node.object, frame),
            node.loc,
          );
        const index = this.evaluateExpression(node.index, frame);
        return { kind: 'index', container, index, loc: node.loc };
      }
      case 'ExceptionCheck': {
        const reference = this.evaluateTarget(node.target, frame);
        const value = this.readReference(reference, node.loc);
        this.checkException(value, node.loc);
        return reference;
      }
      default:
        throw new Error(`unexpected assignment target ${node.kind}`);
    }
  }

  readReference(reference, loc) {
    switch (reference.kind) {
      case 'variable': {
        const value = reference.map.get(reference.name);
        if (value === UNASSIGNED) failRuntime(
          loc,
          `variable '${reference.name}' is used before assignment`,
        );
        return value;
      }
      case 'member':
        return this.getMember(reference.container, reference.name, loc);
      case 'index':
        return this.getIndex(reference.container, reference.index, loc);
      case 'self':
        return reference.value;
      default:
        throw new Error(`unexpected reference ${reference.kind}`);
    }
  }

  writeReference(reference, value, loc) {
    switch (reference.kind) {
      case 'variable':
        reference.map.set(reference.name, value);
        return;
      case 'member':
        this.writeMember(reference.container, reference.name, value, loc);
        return;
      case 'index':
        this.writeIndex(reference.container, reference.index, value, loc);
        return;
      default:
        failRuntime(loc, "cannot assign to 'self'");
    }
  }

  evaluateExpression(node, frame) {
    switch (node.kind) {
      case 'Identifier':
        return this.readIdentifier(node.name, frame, node.loc);
      case 'Self':
        return this.requireSelf(frame, node.loc);
      case 'MemberAccess': {
        if (node.object?.kind === 'GlobalRoot') {
          return this.readGlobalIdentifier(node.name, node.loc);
        }
        const container = node.object === null
          ? this.requireSelf(frame, node.loc)
          : this.evaluateExpression(node.object, frame);
        return this.getMember(container, node.name, node.loc);
      }
      case 'GlobalRoot':
        return this.globalNamespace;
      case 'IndexAccess': {
        const container = node.object === null
          ? this.requireSelf(frame, node.loc)
          : this.evaluateExpression(node.object, frame);
        const index = this.evaluateExpression(node.index, frame);
        return this.getIndex(container, index, node.loc);
      }
      case 'Call': {
        const callee = node.callee === null
          ? this.requireSelf(frame, node.loc)
          : this.evaluateExpression(node.callee, frame);
        const args = node.args.map((arg) => this.evaluateExpression(arg, frame));
        return this.callValue(callee, args, node.loc);
      }
      case 'New': {
        const target = this.evaluateExpression(node.object, frame);
        const args = node.args.map((arg) => this.evaluateExpression(arg, frame));
        if (target === UNINITIALIZED) panicUninitialized(node.loc);
        if (!(target instanceof ClassValue)) {
          failRuntime(
            node.loc,
            `value of kind '${kindOf(target)}' is not a class`,
          );
        }
        return this.construct(target, args, node.loc);
      }
      case 'ExceptionCheck': {
        const value = node.target === null
          ? this.requireSelf(frame, node.loc)
          : this.evaluateExpression(node.target, frame);
        return this.checkException(value, node.loc);
      }
      case 'Binary':
        return this.evaluateBinary(node, frame);
      case 'Unary':
        return unary(
          node.op,
          this.evaluateExpression(node.operand, frame),
          node.loc,
        );
      case 'Assign':
        return this.evaluateAssign(node, frame);
      case 'ArrayLiteral':
        return this.createList(
          this.evaluateExpression(node.size, frame),
          node.loc,
        );
      case 'ListLiteral':
        return new ListValue(node.elements.map(
          (element) => this.evaluateExpression(element, frame),
        ));
      case 'Group':
        return this.evaluateExpression(node.expression, frame);
      case 'AnonFunc':
        return new FunctionValue({
          name: null,
          params: node.body.params,
          body: node.body,
          topNamespace: frame.topNamespace,
        });
      case 'AnonClass':
        return this.createClassValue(null, node.body, frame.topNamespace);
      case 'NativeCall':
        return this.evaluateNative(node, frame);
      case 'IntLiteral':
        if (node.value === null) failRuntime(
          node.loc,
          `integer literal '${node.raw}' is out of range`,
        );
        return node.value;
      case 'FloatLiteral':
        return node.value;
      case 'StringLiteral':
        return node.value;
      case 'BoolLiteral':
        return node.value;
      case 'UnitLiteral':
        return UNIT;
      default:
        throw new Error(`unexpected expression ${node.kind}`);
    }
  }

  evaluateBinary(node, frame) {
    if (node.op === '&&' || node.op === '||') {
      const left = this.evaluateExpression(node.left, frame);
      const truthy = isTruthy(left, node.loc);
      if (node.op === '&&' ? !truthy : truthy) return left;
      return this.evaluateExpression(node.right, frame);
    }
    const left = this.evaluateExpression(node.left, frame);
    const right = this.evaluateExpression(node.right, frame);
    switch (node.op) {
      case '==':
        return equals(left, right, node.loc);
      case '!=':
        return !equals(left, right, node.loc);
      case '<':
      case '<=':
      case '>':
      case '>=':
        return compare(node.op, left, right, node.loc);
      default:
        return binary(node.op, left, right, node.loc);
    }
  }

  evaluateAssign(node, frame) {
    const reference = this.evaluateTarget(node.target, frame);
    const targetLoc = node.target.loc;
    if (node.op === '=') {
      const value = this.evaluateExpression(node.value, frame);
      this.writeReference(reference, value, node.loc);
      return value;
    }
    const current = this.readReference(reference, targetLoc);
    if (node.op === '&&=' || node.op === '||=') {
      const truthy = isTruthy(current, targetLoc);
      if (node.op === '&&=' ? !truthy : truthy) return current;
      const value = this.evaluateExpression(node.value, frame);
      this.writeReference(reference, value, node.loc);
      return value;
    }
    const operand = this.evaluateExpression(node.value, frame);
    const result = binary(node.op.slice(0, -1), current, operand, node.loc);
    this.writeReference(reference, result, node.loc);
    return result;
  }

  evaluateNative(node, frame) {
    const args = node.args.map((arg) => this.evaluateExpression(arg, frame));
    const name = args[0];
    if (name === UNINITIALIZED) panicUninitialized(node.loc);
    if (typeof name !== 'string') failRuntime(
      node.loc,
      'native function name must be a string',
    );
    const nativeCall = this.nativeCalls.get(name);
    if (!nativeCall) failRuntime(node.loc, `unknown native function '${name}'`);
    return nativeCall(args.slice(1), node.loc);
  }

  createList(size, loc) {
    if (size === UNINITIALIZED) panicUninitialized(loc);
    if (typeof size !== 'bigint') failRuntime(
      loc,
      'list length must be an integer',
    );
    if (size < 0n) failRuntime(loc, 'list length must be non-negative');
    if (size > 4294967295n) failRuntime(loc, 'list length is too large');
    return new ListValue(new Array(Number(size)).fill(UNINITIALIZED));
  }

  lookupObjectMember(object, name) {
    if (object.members.has(name)) return {
      found: true,
      value: object.members.get(name)
    };
    if (object.classValue.methods.has(name)) return {
      found: true,
      value: this.boundMethod(object, name)
    };
    if (object.classValue.memberClasses.has(name)) {
      return { found: true, value: object.classValue.memberClasses.get(name) };
    }
    return { found: false, value: undefined };
  }

  boundMethod(object, name) {
    let bound = object.boundMethods.get(name);
    if (!bound) {
      const method = object.classValue.methods.get(name);
      bound = new FunctionValue({
        name: method.name,
        params: method.params,
        body: method.body,
        topNamespace: method.topNamespace,
        boundSelf: object,
      });
      object.boundMethods.set(name, bound);
    }
    return bound;
  }

  lookupErrorMember(value, name) {
    if (value === UNINITIALIZED) {
      if (name === '@is_error') return {
        found: true,
        value: UNINITIALIZED_IS_ERROR
      };
      if (name === '@error') return { found: true, value: UNINITIALIZED_ERROR };
      return { found: false, value: undefined };
    }
    if (value instanceof ObjectValue) return this.lookupObjectMember(
      value,
      name,
    );
    return { found: false, value: undefined };
  }

  getMember(container, name, loc) {
    if (container === UNINITIALIZED) {
      if (name === '@is_error') return UNINITIALIZED_IS_ERROR;
      if (name === '@error') return UNINITIALIZED_ERROR;
      return panicUninitialized(loc);
    }
    if (container instanceof ObjectValue) {
      const member = this.lookupObjectMember(container, name);
      if (!member.found) failRuntime(
        loc,
        `member '${name}' does not exist`,
      );
      if (member.value === UNASSIGNED) failRuntime(
        loc,
        `member '${name}' is used before assignment`,
      );
      return member.value;
    }
    if (container instanceof ClassValue) {
      if (container.memberClasses.has(name)) return container.memberClasses.get(
        name,
      );
      return failRuntime(loc, `member '${name}' does not exist`);
    }
    if (container instanceof Namespace) {
      const owner = container.findOwner(name);
      if (!owner) return failRuntime(loc, `undefined name '${name}'`);
      if (owner.value === UNASSIGNED) failRuntime(
        loc,
        `variable '${name}' is used before assignment`,
      );
      return owner.value;
    }
    if (container instanceof ModuleValue) return this.readModuleMember(
      container,
      name,
      loc,
    );
    if (typeof container === 'string') return failRuntime(
      loc,
      `string has no member '${name}'`,
    );
    return failRuntime(
      loc,
      `value of kind '${kindOf(container)}' has no members`,
    );
  }

  readModuleMember(moduleValue, name, loc) {
    const owner = moduleValue.namespace ?
      moduleValue.namespace.findLocalOwner(name) :
      null;
    if (owner) {
      if (owner.value === UNASSIGNED) failRuntime(
        loc,
        `member '${name}' is used before assignment`,
      );
      return owner.value;
    }
    if (moduleValue.exposed.has(name)) return moduleValue.exposed.get(name);
    return failRuntime(
      loc,
      `module '${moduleValue.symbol.name}' has no member '${name}'`,
    );
  }

  writeMember(container, name, value, loc) {
    if (container === UNINITIALIZED) return panicUninitialized(loc);
    if (container instanceof ObjectValue) {
      if (container.members.has(name)) {
        container.members.set(name, value);
        return;
      }
      if (container.classValue.methods.has(name)) failRuntime(
        loc,
        `cannot assign to method '${name}'`,
      );
      if (container.classValue.memberClasses.has(name)) {
        failRuntime(
          loc,
          `cannot assign to member class '${name}'`,
        );
      }
      return failRuntime(loc, `member '${name}' does not exist`);
    }
    if (container instanceof ClassValue) {
      if (container.memberClasses.has(name)) failRuntime(
        loc,
        `cannot assign to member class '${name}'`,
      );
      return failRuntime(loc, `member '${name}' does not exist`);
    }
    if (container instanceof ModuleValue) return failRuntime(
      loc,
      `cannot assign to module member '${name}'`,
    );
    return failRuntime(
      loc,
      `value of kind '${kindOf(container)}' has no members`,
    );
  }

  getIndex(container, index, loc) {
    if (container === UNINITIALIZED) return panicUninitialized(loc);
    ensureInitialized(index, loc);
    if (container instanceof ListValue) {
      return container.elements[this.listIndex(container, index, loc)];
    }
    if (typeof container === 'string') {
      if (typeof index !== 'bigint') failRuntime(
        loc,
        'string index must be an integer',
      );
      const characters = Array.from(container);
      if (index < 0n || index >= BigInt(characters.length)) failRuntime(
        loc,
        'string index out of range',
      );
      return characters[Number(index)];
    }
    return failRuntime(
      loc,
      `value of kind '${kindOf(container)}' is not indexable`,
    );
  }

  listIndex(list, index, loc) {
    if (typeof index !== 'bigint') failRuntime(
      loc,
      'list index must be an integer',
    );
    if (index < 0n || index >= BigInt(list.elements.length)) failRuntime(
      loc,
      'list index out of range',
    );
    return Number(index);
  }

  writeIndex(container, index, value, loc) {
    if (container === UNINITIALIZED) return panicUninitialized(loc);
    ensureInitialized(index, loc);
    if (container instanceof ListValue) {
      container.elements[this.listIndex(container, index, loc)] = value;
      return;
    }
    if (typeof container === 'string') return failRuntime(
      loc,
      'strings are immutable',
    );
    return failRuntime(
      loc,
      `value of kind '${kindOf(container)}' is not indexable`,
    );
  }

  checkException(value, loc) {
    if (value === UNINITIALIZED) throw new PropagationSignal(value, loc);
    if (this.isErrorValue(value, loc)) throw new PropagationSignal(value, loc);
    return value;
  }

  isErrorValue(value, loc) {
    if (value === UNINITIALIZED) return true;
    if (!(value instanceof ObjectValue)) return false;
    const member = this.lookupObjectMember(value, '@is_error');
    if (!member.found) return false;
    if (member.value === UNASSIGNED) failRuntime(
      loc,
      "member '@is_error' is used before assignment",
    );
    if (!isCallable(member.value)) failRuntime(
      loc,
      "'@is_error' is not callable",
    );
    const result = this.callValue(member.value, [], loc);
    if (result === UNINITIALIZED) panicUninitialized(loc);
    return isTruthy(result, loc);
  }

  requireCallableMember(target, name, loc) {
    if (target === UNINITIALIZED) return panicUninitialized(loc);
    if (!(target instanceof ObjectValue)) {
      return failRuntime(
        loc,
        `value of kind '${kindOf(target)}' has no member '${name}'`,
      );
    }
    const member = this.lookupObjectMember(target, name);
    if (!member.found) failRuntime(
      loc,
      `member '${name}' does not exist`,
    );
    if (member.value === UNASSIGNED) failRuntime(
      loc,
      `member '${name}' is used before assignment`,
    );
    if (!isCallable(member.value)) failRuntime(loc, `'${name}' is not callable`);
    return member.value;
  }

  callValue(callee, args, loc) {
    if (callee === UNINITIALIZED) return panicUninitialized(loc);
    if (callee instanceof BuiltinFunction) {
      if (args.length !== callee.arity) {
        failRuntime(
          loc,
          `'${callee.name}' expects ${callee.arity} argument(s), got ${
            args.length
          }`,
        );
      }
      return callee.impl(args, loc);
    }
    if (callee instanceof FunctionValue) return this.callFunction(
      callee,
      args,
      loc,
    );
    return failRuntime(loc, `value of kind '${kindOf(callee)}' is not callable`);
  }

  callFunction(fn, args, loc) {
    if (args.length !== fn.params.length) {
      const label = fn.name === null ?
        'anonymous function' :
        `function '${fn.name}'`;
      failRuntime(
        loc,
        `${label} expects ${fn.params.length} argument(s), got ${args.length}`,
      );
    }
    const frame = new Frame('func', fn.topNamespace, { self: fn.boundSelf });
    const scope = frame.pushScope();
    if (fn.selfName !== null) scope.set(fn.selfName, fn);
    fn.params.forEach((param, index) => scope.set(param, args[index]));
    try {
      if (fn.body.kind === 'FuncExprBody') return this.evaluateExpression(
        fn.body.expression,
        frame,
      );
      this.executeBlockContents(fn.body.body, frame);
    } catch (signal) {
      if (signal instanceof ReturnSignal) return signal.value;
      if (signal instanceof PropagationSignal) return signal.value;
      throw signal;
    }
    return UNIT;
  }
}
