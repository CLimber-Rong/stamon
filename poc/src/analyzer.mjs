import path from 'node:path';
import { Node } from './ast.mjs';
import { Diagnostic, StaticError } from './diagnostics.mjs';

export class ModuleSymbol {
  constructor(name, parent, fileKey, astNode, body = null) {
    this.name = name;
    this.parent = parent;
    this.children = new Map();
    this.body = body;
    this.fileKey = fileKey;
    this.aliasTarget = null;
    this.astNode = astNode;
    this.definingScope = null;
  }
}

export class ProgramInfo {
  constructor(entry, loader, globalScope) {
    this.entry = entry;
    this.loader = loader;
    this.globalScope = globalScope;
  }
}

export function analyzeProgram(entryFileRecord, loader) {
  const analyzer = new Analyzer(loader);
  analyzer.analyzeEntry(entryFileRecord);
  return new ProgramInfo(entryFileRecord, loader, analyzer.globalScope);
}

const ScopeKind = {
  Top: 'top',
  Func: 'func',
  Block: 'block',
  Class: 'class',
  Init: 'init',
};

const FrameKind = {
  Top: 'top',
  Func: 'func',
  ClassBody: 'classBody',
};

const BindingKind = {
  Var: 'var',
  Param: 'param',
  ForVar: 'forVar',
  Import: 'import',
  Func: 'func',
  Class: 'class',
  MemberVar: 'memberVar',
  MemberImport: 'memberImport',
  Method: 'method',
  MemberClass: 'memberClass',
};

const MEMBER_KINDS = new Set([
  BindingKind.MemberVar,
  BindingKind.MemberImport,
  BindingKind.Method,
  BindingKind.MemberClass,
]);

class Binding {
  constructor(name, kind, loc, owner = null, origin = null) {
    this.name = name;
    this.kind = kind;
    this.loc = loc;
    this.owner = owner;
    this.origin = origin;
    this.moduleSymbol = null;
  }
}

// 当前帧的已赋值集合：vars 记录局部/顶层变量，members 记录类成员。
class AssignState {
  constructor(vars = new Set(), members = new Set()) {
    this.vars = vars;
    this.members = members;
  }

  clone() {
    return new AssignState(new Set(this.vars), new Set(this.members));
  }

  static intersect(states) {
    const [first, ...rest] = states;
    const vars = new Set([...first.vars].filter(
      (item) => rest.every((state) => state.vars.has(item))
    ));
    const members = new Set([...first.members].filter(
      (item) => rest.every((state) => state.members.has(item))
    ));
    return new AssignState(vars, members);
  }
}

class Frame {
  constructor(kind, topScope, classCtx = null) {
    this.kind = kind;
    this.topScope = topScope;
    this.classCtx = classCtx;
    this.state = new AssignState();
    this.loopDepth = 0;
  }
}

class ClassContext {
  constructor() {
    this.members = new Map();
    this.allMembers = new Set();
    this.memberLocs = new Map();
  }
}

class Scope {
  constructor(kind, parent, frame) {
    this.kind = kind;
    this.parent = parent;
    this.frame = frame;
    this.bindings = new Map();
    this.top = parent ? parent.top : this;
  }
}

class TopScope extends Scope {
  constructor(fileKey, fileRecord, ownerModule = null, parentScope = null) {
    super(ScopeKind.Top, null, null);
    this.top = this;
    this.fileKey = fileKey;
    this.fileRecord = fileRecord;
    this.ownerModule = ownerModule;
    this.parentScope = parentScope;
    this.moduleTable = new Map();
    this.moduleExposures = new Map();
    this.fileUnits = [];
    this.finalAssigned = new Set();
  }

  // 本作用域命名空间只包含自身绑定与引入的文件单元，不含父作用域。
  localBinding(name, seen = new Set()) {
    if (seen.has(this)) return null;
    seen.add(this);
    const own = this.bindings.get(name);
    if (own) return own;
    for (const unit of this.fileUnits) {
      const found = unit.scope.localBinding(name, seen);
      if (found) return found;
    }
    return null;
  }

  localModule(name, seen = new Set()) {
    if (seen.has(this)) return null;
    seen.add(this);
    const own = this.moduleTable.get(name);
    if (own) return own;
    for (const unit of this.fileUnits) {
      const found = unit.scope.localModule(name, seen);
      if (found) return found;
    }
    return null;
  }

  // 名称查询先查本作用域，再沿模块父作用域链向上查找。
  findBinding(name) {
    const local = this.localBinding(name);
    if (local) return local;
    return this.parentScope ? this.parentScope.findBinding(name) : null;
  }

  findModule(name) {
    const local = this.localModule(name);
    if (local) return local;
    return this.parentScope ? this.parentScope.findModule(name) : null;
  }
}

class FuncScope extends Scope {
  constructor(parent, frame) {
    super(ScopeKind.Func, parent, frame);
    this.selfBinding = null;
  }
}

class ClassScope extends Scope {
  constructor(parent, frame, classCtx) {
    super(ScopeKind.Class, parent, frame);
    this.classCtx = classCtx;
    this.names = new Set();
  }
}

class Analyzer {
  constructor(loader) {
    this.loader = loader;
    this.frame = null;
    this.scope = null;
    this.globalScope = null;
    this.fileStates = new Map();
    this.fileScopes = new Map();
    this.moduleStates = new Map();
    this.moduleScopes = new Map();
    this.symbolOrigins = new Map();
    this.aliasRefs = new Map();
    this.declAliases = new Map();
    this.declPrimary = new Map();
    this.aliasResolving = new Set();
  }

  fail(message, loc) {
    throw new StaticError(Diagnostic.error(message, loc));
  }

  normalFlow() {
    return { fallsThrough: true, returns: false };
  }

  analyzeEntry(entry) {
    const canonical = path.resolve(entry.key);
    this.fileStates.set(canonical, 'analyzing');
    const scope = new TopScope(entry.key, entry);
    this.globalScope = scope;
    this.fileScopes.set(canonical, scope);
    this.analyzeTopStatements(scope, entry.ast.body);
    this.analyzeAllModules(scope);
    this.fileStates.set(canonical, 'analyzed');
  }

  // 严格检查模式对未被导入的模块也做完整语义分析。
  analyzeAllModules(scope, seenScopes = new Set()) {
    if (!scope || seenScopes.has(scope)) return;
    seenScopes.add(scope);
    for (const symbol of scope.moduleTable.values()) {
      const concrete = this.resolveAlias(symbol);
      if (concrete.body !== null) this.ensureModuleAnalyzed(concrete);
      this.analyzeAllModules(this.moduleScopes.get(concrete), seenScopes);
    }
    for (const unit of scope.fileUnits) this.analyzeAllModules(
      unit.scope,
      seenScopes
    );
  }

  // 程序顶层、文件顶层与模块体共用同一套顺序分析流程。
  analyzeTopStatements(topScope, statements) {
    const savedFrame = this.frame;
    const savedScope = this.scope;
    this.frame = new Frame(FrameKind.Top, topScope);
    this.scope = topScope;
    this.registerTopDeclarations(topScope, statements);
    this.analyzeTopBody(statements);
    topScope.finalAssigned = new Set(this.frame.state.vars);
    this.frame = savedFrame;
    this.scope = savedScope;
  }

  analyzeTopBody(statements) {
    for (const stmt of statements) this.analyzeTopStatement(stmt);
  }

  registerTopDeclarations(topScope, statements) {
    for (const stmt of statements) {
      if (stmt.kind === 'ModuleDecl') this.registerModuleDecl(topScope, stmt);
      else if (stmt.kind === 'ModuleExpr') this.registerModuleExpr(
        topScope,
        stmt
      );
    }
    this.registerHoistedDeclarations(topScope, statements);
  }

  registerHoistedDeclarations(topScope, statements) {
    for (const stmt of statements) {
      if (stmt.kind === 'FuncDecl') this.declareTopHoisted(
        topScope,
        stmt.name,
        BindingKind.Func,
        stmt.loc
      );
      else if (stmt.kind === 'ClassDecl') this.declareTopHoisted(
        topScope,
        stmt.name,
        BindingKind.Class,
        stmt.loc
      );
    }
  }

  declareTopHoisted(topScope, name, kind, loc) {
    if (topScope.localModule(name) || topScope.localBinding(name)) {
      this.fail(`duplicate declaration of '${name}'`, loc);
    }
    topScope.bindings.set(
      name,
      new Binding(name, kind, loc, this.frame, topScope.fileRecord)
    );
  }

  analyzeTopStatement(stmt) {
    switch (stmt.kind) {
      case 'Import':
        this.analyzeImport(stmt);
        return;
      case 'ModuleDecl':
        for (const alias of this.declAliases.get(stmt) ?? []) this.resolveAlias(
          alias
        );
        return;
      case 'ModuleExpr':
        for (const alias of this.declAliases.get(stmt) ?? []) this.resolveAlias(
          alias
        );
        return;
      case 'FuncDecl':
        this.analyzeFunction(
          stmt.body,
          stmt.loc,
          { selfClass: null, name: stmt.name, selfBinding: null }
        );
        return;
      case 'ClassDecl':
        this.analyzeClassBody(stmt.body, stmt);
        return;
      default:
        this.analyzeStmt(stmt);
    }
  }

  analyzeImport(stmt) {
    if (stmt.source.kind === 'StringLiteral') this.analyzeFileImport(stmt);
    else this.analyzeModuleImport(stmt);
  }

  analyzeFileImport(stmt) {
    const topScope = this.scope;
    const spec = stmt.source.value;
    const record = this.loader.loadImport(spec, stmt.loc);
    const fileScope = this.analyzeImportedFile(record);
    this.attachFileUnit(topScope, record, fileScope, stmt.loc);
    this.mergeScopeExposures(fileScope);
    stmt.target = { kind: 'file', file: record };
  }

  analyzeImportedFile(record) {
    const canonical = path.resolve(record.key);
    const state = this.fileStates.get(canonical);
    if (state === 'analyzing') return this.fileScopes.get(canonical);
    if (state === 'analyzed') return this.fileScopes.get(canonical);
    this.fileStates.set(canonical, 'analyzing');
    const scope = new TopScope(record.key, record, null, this.scope);
    this.fileScopes.set(canonical, scope);
    this.analyzeTopStatements(scope, record.ast.body);
    this.fileStates.set(canonical, 'analyzed');
    return scope;
  }

  attachFileUnit(topScope, record, fileScope, loc) {
    if (topScope.fileUnits.some((unit) => unit.scope === fileScope)) return;
    for (const entry of this.collectNamespace(fileScope)) {
      this.checkFileEntryConflict(topScope, entry, loc);
    }
    topScope.fileUnits.push({ fileRecord: record, scope: fileScope });
    for (const binding of fileScope.finalAssigned) this.frame.state.vars.add(
      binding
    );
  }

  collectNamespace(scope, entries = [], seen = new Set()) {
    if (seen.has(scope)) return entries;
    seen.add(scope);
    for (const binding of scope.bindings.values()) {
      entries.push({
        kind: 'binding',
        name: binding.name,
        binding,
        origin: scope.fileRecord
      });
    }
    for (const module of scope.moduleTable.values()) {
      const origin = this.symbolOrigins.get(module) ?? scope.fileRecord;
      entries.push({ kind: 'module', name: module.name, module, origin });
    }
    for (const unit of scope.fileUnits) this.collectNamespace(
      unit.scope,
      entries,
      seen
    );
    return entries;
  }

  moduleOrigin(symbol) {
    return this.symbolOrigins.get(symbol) ?? null;
  }

  checkFileEntryConflict(topScope, entry, loc) {
    const existingBinding = topScope.localBinding(entry.name);
    const existingModule = topScope.localModule(entry.name);
    if (entry.kind === 'binding') {
      if (existingBinding && existingBinding.origin !== entry.origin) {
        const sameImport = existingBinding.kind === BindingKind.Import
          && entry.binding.kind === BindingKind.Import
          && existingBinding.moduleSymbol === entry.binding.moduleSymbol;
        if (!sameImport) this.fail(
          `duplicate declaration of '${entry.name}'`,
          loc
        );
      }
      if (existingModule && this.moduleOrigin(existingModule) !== entry.origin) {
        const allowed = entry.binding.kind === BindingKind.Import
          && entry.binding.moduleSymbol === this.resolveAlias(existingModule);
        if (!allowed) this.fail(`duplicate declaration of '${entry.name}'`, loc);
      }
      return;
    }
    if (existingModule && this.moduleOrigin(existingModule) !== entry.origin) {
      this.fail(`duplicate declaration of '${entry.name}'`, loc);
    }
    if (existingBinding && existingBinding.origin !== entry.origin) {
      const allowed = existingBinding.kind === BindingKind.Import
        && existingBinding.moduleSymbol === this.resolveAlias(entry.module);
      if (!allowed) this.fail(`duplicate declaration of '${entry.name}'`, loc);
    }
  }

  analyzeModuleImport(stmt) {
    const topScope = this.scope;
    const source = stmt.source;
    const bindName = source.names[0];
    const resolved = this.resolveModulePath(topScope, source, stmt.loc);
    const existingBinding = topScope.localBinding(bindName);
    const existingModule = topScope.localModule(bindName);
    const sameImport = existingBinding?.kind === BindingKind.Import
      && existingBinding.moduleSymbol === resolved.rootModule;
    if ((existingBinding && !sameImport)
      || (existingModule
        && this.resolveAlias(existingModule) !== resolved.rootModule)) {
      this.fail(`duplicate declaration of '${bindName}'`, stmt.loc);
    }
    for (const module of resolved.chain) this.ensureModuleAnalyzed(
      module,
      stmt.loc
    );
    const initChain = this.buildInitChain(resolved.chain);
    this.mergeModuleExposures(initChain);
    const binding = sameImport
      ? existingBinding
      : new Binding(
        bindName,
        BindingKind.Import,
        stmt.loc,
        this.frame,
        topScope.fileRecord
      );
    if (!sameImport) {
      binding.moduleSymbol = resolved.rootModule;
      topScope.bindings.set(bindName, binding);
    }
    this.frame.state.vars.add(binding);
    this.mergeModuleAssignments(resolved.chain);
    for (const exposure of resolved.exposures) this.recordExposure(exposure);
    stmt.target = {
      kind: 'module',
      bindName,
      bindingModule: resolved.rootModule,
      initChain,
      exposures: resolved.exposures,
    };
  }

  recordExposure(exposure) {
    const topScope = this.scope.top;
    let map = topScope.moduleExposures.get(exposure.parent);
    if (!map) {
      map = new Map();
      topScope.moduleExposures.set(exposure.parent, map);
    }
    map.set(exposure.name, exposure.module);
  }

  mergeModuleExposures(modules) {
    for (const symbol of modules) {
      const scope = this.moduleScopes.get(symbol);
      if (scope) this.mergeScopeExposures(scope);
    }
  }

  mergeScopeExposures(sourceScope) {
    for (const [parent, modules] of sourceScope.moduleExposures) {
      for (const [name, module] of modules) this.recordExposure(
        { parent, name, module }
      );
    }
  }

  mergeModuleAssignments(modules) {
    for (const symbol of modules) {
      const scope = this.moduleScopes.get(symbol);
      if (!scope) continue;
      for (const binding of scope.finalAssigned) {
        if (binding.owner?.kind === FrameKind.Top
          && this.moduleBindingIsVisibleOutside(scope, binding)) {
          this.frame.state.vars.add(binding);
        }
      }
    }
  }

  moduleBindingIsVisibleOutside(moduleScope, binding) {
    if (this.globalScope.findBinding(binding.name) === binding) return true;
    for (let scope = moduleScope.parentScope; scope; scope = scope.parentScope) {
      if (scope.findBinding(binding.name) === binding) return true;
    }
    return false;
  }

  // 按依赖在前、祖先在前的顺序展开模块初始化链，循环导入只保留先访问到的模块。
  buildInitChain(chain) {
    const order = [];
    const done = new Set();
    const visit = (symbol) => {
      if (done.has(symbol)) return;
      done.add(symbol);
      for (const ancestor of this.moduleAncestors(symbol)) visit(ancestor);
      order.push(symbol);
    };
    for (const symbol of chain) visit(symbol);
    return order;
  }

  moduleAncestors(symbol) {
    const ancestors = [];
    let current = symbol.parent;
    while (current) {
      ancestors.unshift(current);
      current = current.parent;
    }
    return ancestors;
  }

  registerModuleDecl(scope, stmt) {
    for (const nameNode of stmt.names) {
      if (nameNode.isGlobal) this.fail(
        "module declaration cannot use 'global' qualifier",
        nameNode.loc
      );
    }
    const [first, ...rest] = stmt.names;
    const primary = this.createModulePath(
      scope,
      first.names,
      stmt,
      stmt.body,
      first.loc
    );
    const aliases = rest.map((node) => this.createAliasSymbol(
      scope,
      node.names[0],
      stmt,
      { target: primary },
      node.loc,
    ));
    this.declAliases.set(stmt, aliases);
  }

  registerModuleExpr(scope, stmt) {
    const targets = [stmt.target, ...stmt.sources.slice(0, -1)];
    for (const aliasNode of targets) {
      if (aliasNode.isGlobal) this.fail(
        "module alias cannot use 'global' qualifier",
        aliasNode.loc
      );
      if (aliasNode.names.length !== 1) {
        this.fail(
          'module alias must be declared in the current module or global scope',
          aliasNode.loc
        );
      }
    }
    const rightmost = stmt.sources[stmt.sources.length - 1];
    let previous = null;
    const aliases = [];
    for (let i = targets.length - 1; i >= 0; i -= 1) {
      const node = targets[i];
      const ref = previous
        ? { target: previous }
        : { scope, qualified: rightmost };
      const alias = this.createAliasSymbol(
        scope,
        node.names[0],
        stmt,
        ref,
        node.loc
      );
      aliases.unshift(alias);
      previous = alias;
    }
    this.declAliases.set(stmt, aliases);
  }

  createModuleSymbol(scope, name, parent, stmt, body) {
    const symbol = new ModuleSymbol(name, parent, scope.fileKey, stmt, body);
    this.symbolOrigins.set(symbol, scope.fileRecord);
    return symbol;
  }

  emptyModuleBody(stmt) {
    return new Node('ModuleBody', stmt.loc, { body: [] });
  }

  attachRootModule(scope, symbol) {
    symbol.parent = scope.ownerModule;
    if (scope.ownerModule) scope.ownerModule.children.set(symbol.name, symbol);
    scope.moduleTable.set(symbol.name, symbol);
  }

  createModulePath(scope, names, stmt, body, loc) {
    const rootName = names[0];
    if (scope.localModule(rootName) || scope.localBinding(rootName)) {
      this.fail(`duplicate declaration of '${rootName}'`, loc);
    }
    const rootBody = names.length === 1 ? body : this.emptyModuleBody(stmt);
    const root = this.createModuleSymbol(scope, rootName, null, stmt, rootBody);
    root.definingScope = scope;
    this.attachRootModule(scope, root);
    let current = root;
    for (let i = 1; i < names.length; i += 1) {
      const parentScope = this.ensureModuleScope(current);
      const childBody = i === names.length - 1
        ? body
        : this.emptyModuleBody(stmt);
      const child = this.createModuleSymbol(
        scope,
        names[i],
        current,
        stmt,
        childBody
      );
      child.definingScope = parentScope;
      current.children.set(names[i], child);
      parentScope.moduleTable.set(names[i], child);
      current = child;
    }
    return current;
  }

  createAliasSymbol(scope, name, stmt, ref, loc) {
    if (scope.localModule(name) || scope.localBinding(name)) {
      this.fail(`duplicate declaration of '${name}'`, loc);
    }
    const alias = this.createModuleSymbol(scope, name, null, stmt, null);
    alias.definingScope = scope;
    this.attachRootModule(scope, alias);
    this.aliasRefs.set(alias, { ...ref, loc });
    return alias;
  }

  resolveAlias(symbol) {
    if (!this.aliasRefs.has(symbol)) return symbol;
    if (symbol.aliasTarget) return symbol.aliasTarget;
    if (this.aliasResolving.has(symbol)) {
      this.fail(
        `circular module alias '${symbol.name}'`,
        this.aliasRefs.get(symbol).loc
      );
    }
    this.aliasResolving.add(symbol);
    const ref = this.aliasRefs.get(symbol);
    const concrete = ref.target
      ? this.resolveAlias(ref.target)
      : this.resolveModulePath(ref.scope, ref.qualified, ref.loc).targetModule;
    this.aliasResolving.delete(symbol);
    symbol.aliasTarget = concrete;
    return concrete;
  }

  // 无限定符时按当前作用域到父作用域逐级匹配相对路径，
  // 全部失败后再从全局绝对匹配。
  resolveModulePath(scope, qualified, loc) {
    const names = qualified.names;
    if (qualified.isGlobal) {
      const attempt = this.matchModulePath(this.globalScope, names);
      if (attempt.result) return attempt.result;
      return this.failModulePath(names, attempt, loc);
    }
    const visited = new Set();
    let failure = null;
    for (let current = scope; current; current = current.parentScope) {
      if (visited.has(current)) break;
      visited.add(current);
      const attempt = this.matchModulePath(current, names, loc);
      if (attempt.result) return attempt.result;
      failure = this.pickModuleFailure(failure, attempt);
    }
    if (!visited.has(this.globalScope)) {
      const attempt = this.matchModulePath(this.globalScope, names, loc);
      if (attempt.result) return attempt.result;
      failure = this.pickModuleFailure(failure, attempt);
    }
    return this.failModulePath(names, failure, loc);
  }

  matchModulePath(scope, names, loc) {
    let rootSymbol = scope.localModule(names[0]);
    if (!rootSymbol) {
      const binding = scope.localBinding(names[0]);
      if (!binding) return { rank: 1, reason: 'missingRoot' };
      if (binding.kind !== BindingKind.Import || !binding.moduleSymbol) {
        return { rank: 2, reason: 'notModule' };
      }
      rootSymbol = binding.moduleSymbol;
    }
    const rootModule = this.resolveAlias(rootSymbol);
    this.ensureModuleAnalyzed(rootModule, loc);
    this.ensureModuleScope(rootModule);
    const chain = [rootModule];
    const exposures = [];
    let current = rootModule;
    for (let i = 1; i < names.length; i += 1) {
      this.ensureModuleAnalyzed(current, loc);
      this.ensureModuleScope(current);
      const segment = names[i];
      const currentScope = this.ensureModuleScope(current);
      const child = current.children.get(segment)
        ?? currentScope.localModule(segment);
      if (!child) {
        return {
          rank: 3,
          reason: 'missingChild',
          prefix: names.slice(0, i).join('.')
        };
      }
      const concrete = this.resolveAlias(child);
      exposures.push({ parent: current, name: segment, module: concrete });
      if (!chain.includes(concrete)) chain.push(concrete);
      current = concrete;
    }
    return {
      result: {
        rootName: names[0],
        rootModule,
        targetModule: current,
        chain,
        exposures,
      },
    };
  }

  pickModuleFailure(current, attempt) {
    return !current || attempt.rank > current.rank ? attempt : current;
  }

  failModulePath(names, failure, loc) {
    if (failure?.reason === 'notModule') this.fail(
      `'${names[0]}' is not a module`,
      loc
    );
    if (failure?.reason === 'missingChild') {
      this.fail(`module '${failure.prefix}' is not defined`, loc);
    }
    this.fail(`module '${names[0]}' is not defined`, loc);
  }

  // 模块顶层作用域只在首次需要时建立，同时登记模块体顶层的模块头。
  ensureModuleScope(symbol) {
    const existing = this.moduleScopes.get(symbol);
    if (existing) return existing;
    const fileRecord = this.loader.get(symbol.fileKey);
    const scope = new TopScope(
      symbol.fileKey,
      fileRecord,
      symbol,
      symbol.definingScope
    );
    this.moduleScopes.set(symbol, scope);
    for (const [name, child] of symbol.children) scope.moduleTable.set(
      name,
      child
    );
    const savedFrame = this.frame;
    const savedScope = this.scope;
    this.frame = new Frame(FrameKind.Top, scope);
    this.scope = scope;
    const statements = symbol.body?.body ?? [];
    for (const stmt of statements) {
      if (stmt.kind === 'ModuleDecl') this.registerModuleDecl(scope, stmt);
      else if (stmt.kind === 'ModuleExpr') this.registerModuleExpr(scope, stmt);
    }
    this.frame = savedFrame;
    this.scope = savedScope;
    return scope;
  }

  ensureModuleAnalyzed(symbol, loc = null) {
    const state = this.moduleStates.get(symbol);
    if (state === 'analyzing' || state === 'analyzed') return;
    const parent = symbol.definingScope?.ownerModule ?? null;
    if (parent) this.ensureModuleAnalyzed(this.resolveAlias(parent), loc);
    const scope = this.ensureModuleScope(symbol);
    this.moduleStates.set(symbol, 'analyzing');
    const savedFrame = this.frame;
    const savedScope = this.scope;
    this.frame = new Frame(FrameKind.Top, scope);
    this.scope = scope;
    const statements = symbol.body?.body ?? [];
    this.registerHoistedDeclarations(scope, statements);
    this.analyzeTopBody(statements);
    scope.finalAssigned = new Set(this.frame.state.vars);
    this.frame = savedFrame;
    this.scope = savedScope;
    this.moduleStates.set(symbol, 'analyzed');
  }

  analyzeStmt(stmt) {
    switch (stmt.kind) {
      case 'ExprStmt':
        this.analyzeExpr(stmt.expression);
        return this.normalFlow();
      case 'VarDecl':
        this.analyzeVarDecl(stmt);
        return this.normalFlow();
      case 'FuncDecl':
        this.analyzeLocalFunc(stmt);
        return this.normalFlow();
      case 'ClassDecl':
        this.analyzeLocalClass(stmt);
        return this.normalFlow();
      case 'IfStmt':
        return this.analyzeIf(stmt);
      case 'WhileStmt':
        return this.analyzeWhile(stmt);
      case 'ForStmt':
        return this.analyzeFor(stmt);
      case 'BreakStmt':
        if (this.frame.loopDepth === 0) this.fail(
          "'break' outside loop",
          stmt.loc
        );
        return { fallsThrough: false, returns: false };
      case 'ContinueStmt':
        if (this.frame.loopDepth === 0) this.fail(
          "'continue' outside loop",
          stmt.loc
        );
        return { fallsThrough: false, returns: false };
      case 'PanicStmt':
        return { fallsThrough: false, returns: true };
      case 'ReturnStmt':
        return this.analyzeReturn(stmt);
      case 'EmptyStmt':
        return this.normalFlow();
      case 'Import':
        this.fail("'import' is only allowed at top level", stmt.loc);
        return this.normalFlow();
      default:
        throw new Error(`unexpected statement ${stmt.kind}`);
    }
  }

  analyzeStatements(statements) {
    let fallsThrough = true;
    let returns = false;
    let exitState = null;
    for (const stmt of statements) {
      const result = this.analyzeStmt(stmt);
      returns = returns || result.returns;
      if (fallsThrough && !result.fallsThrough) {
        fallsThrough = false;
        exitState = this.frame.state.clone();
      }
    }
    if (!fallsThrough) this.frame.state = exitState;
    return { fallsThrough, returns };
  }

  analyzeBlockContents(block) {
    if (block.kind === 'MultiStmtBlock') return this.analyzeStatements(
      block.body
    );
    return this.analyzeStatements([block.stmt]);
  }

  analyzeBranch(block, startState) {
    const savedScope = this.scope;
    const savedState = this.frame.state;
    this.frame.state = startState;
    this.scope = new Scope(ScopeKind.Block, savedScope, this.frame);
    const result = this.analyzeBlockContents(block);
    const exitState = this.frame.state;
    this.scope = savedScope;
    this.frame.state = savedState;
    return {
      fallsThrough: result.fallsThrough,
      returns: result.returns,
      state: exitState
    };
  }

  analyzeIf(stmt) {
    this.analyzeExpr(stmt.condition);
    let cursor = this.frame.state.clone();
    const branches = [this.analyzeBranch(stmt.consequent, cursor.clone())];
    for (const elif of stmt.elifs) {
      this.frame.state = cursor.clone();
      this.analyzeExpr(elif.condition);
      cursor = this.frame.state.clone();
      branches.push(this.analyzeBranch(elif.block, cursor.clone()));
    }
    const hasElse = stmt.alternate !== null;
    if (hasElse) branches.push(
      this.analyzeBranch(stmt.alternate, cursor.clone())
    );
    else branches.push({
      fallsThrough: true,
      returns: false,
      state: cursor.clone()
    });
    const falling = branches.filter((branch) => branch.fallsThrough);
    const mergeFrom = falling.length > 0 ? falling : branches;
    this.frame.state = AssignState.intersect(
      mergeFrom.map((branch) => branch.state)
    );
    const returns = hasElse && branches.every((branch) => branch.returns);
    return { fallsThrough: falling.length > 0, returns };
  }

  analyzeWhile(stmt) {
    this.analyzeExpr(stmt.condition);
    const condState = this.frame.state.clone();
    const savedScope = this.scope;
    this.scope = new Scope(ScopeKind.Block, savedScope, this.frame);
    this.frame.state = condState.clone();
    this.frame.loopDepth += 1;
    this.analyzeBlockContents(stmt.body);
    this.frame.loopDepth -= 1;
    this.scope = savedScope;
    this.frame.state = condState;
    return this.normalFlow();
  }

  analyzeFor(stmt) {
    for (const item of stmt.items) this.analyzeExpr(item);
    const afterState = this.frame.state.clone();
    const savedScope = this.scope;
    const scope = new Scope(ScopeKind.Block, savedScope, this.frame);
    this.scope = scope;
    const binding = new Binding(
      stmt.name,
      BindingKind.ForVar,
      stmt.loc,
      this.frame
    );
    scope.bindings.set(stmt.name, binding);
    this.frame.state = afterState.clone();
    this.frame.state.vars.add(binding);
    this.frame.loopDepth += 1;
    this.analyzeBlockContents(stmt.body);
    this.frame.loopDepth -= 1;
    this.scope = savedScope;
    this.frame.state = afterState;
    return this.normalFlow();
  }

  analyzeReturn(stmt) {
    if (this.frame.kind === FrameKind.Top) this.fail(
      "'return' outside function",
      stmt.loc
    );
    if (this.frame.kind === FrameKind.ClassBody) {
      if (stmt.value) this.fail('class body cannot return a value', stmt.loc);
      this.checkAllMembersAssigned(stmt.loc);
      return { fallsThrough: false, returns: true };
    }
    if (stmt.value) this.analyzeExpr(stmt.value);
    return { fallsThrough: false, returns: true };
  }

  checkAllMembersAssigned(loc) {
    const ctx = this.frame.classCtx;
    for (const name of ctx.allMembers) {
      if (!this.frame.state.members.has(name)) {
        this.fail(`member '${name}' is not definitely assigned`, loc);
      }
    }
  }

  checkLocalDuplicate(scope, name, loc) {
    if (scope.kind === ScopeKind.Top) {
      if (scope.findBinding(name) || scope.findModule(name)) {
        this.fail(`duplicate declaration of '${name}'`, loc);
      }
      return;
    }
    if (scope.kind === ScopeKind.Class) {
      if (scope.names.has(name)) this.fail(
        `duplicate declaration of '${name}'`,
        loc
      );
      return;
    }
    if (scope.bindings.has(name)) this.fail(
      `duplicate declaration of '${name}'`,
      loc
    );
  }

  analyzeVarDecl(stmt) {
    for (const item of stmt.items) {
      const scope = this.scope;
      this.checkLocalDuplicate(scope, item.name, item.loc);
      if (item.init) this.analyzeExpr(item.init);
      const origin = scope.kind === ScopeKind.Top ? scope.fileRecord : null;
      const binding = new Binding(
        item.name,
        BindingKind.Var,
        item.loc,
        this.frame,
        origin
      );
      scope.bindings.set(item.name, binding);
      if (item.init) this.frame.state.vars.add(binding);
    }
  }

  analyzeLocalFunc(stmt) {
    const scope = this.scope;
    this.checkLocalDuplicate(scope, stmt.name, stmt.loc);
    const binding = new Binding(
      stmt.name,
      BindingKind.Func,
      stmt.loc,
      this.frame
    );
    scope.bindings.set(stmt.name, binding);
    this.analyzeFunction(
      stmt.body,
      stmt.loc,
      { selfClass: null, name: stmt.name, selfBinding: binding }
    );
  }

  analyzeLocalClass(stmt) {
    const scope = this.scope;
    this.checkLocalDuplicate(scope, stmt.name, stmt.loc);
    scope.bindings.set(
      stmt.name,
      new Binding(stmt.name, BindingKind.Class, stmt.loc, this.frame)
    );
    this.analyzeClassBody(stmt.body, stmt);
  }

  analyzeFunction(bodyNode, funcLoc, { selfClass, name, selfBinding }) {
    const savedFrame = this.frame;
    const savedScope = this.scope;
    const topScope = savedScope.top;
    const frame = new Frame(FrameKind.Func, topScope, selfClass);
    const scope = new FuncScope(topScope, frame);
    scope.selfBinding = selfBinding;
    this.frame = frame;
    this.scope = scope;
    this.declareFunctionParams(bodyNode.params, bodyNode.loc);
    if (bodyNode.kind === 'FuncBlockBody') {
      const result = this.analyzeBlockContents(bodyNode.body);
      if (!result.returns) {
        const label = name ? `function '${name}'` : 'anonymous function';
        this.fail(`${label} does not return on all paths`, funcLoc);
      }
    } else {
      this.analyzeExpr(bodyNode.expression);
    }
    this.frame = savedFrame;
    this.scope = savedScope;
  }

  declareFunctionParams(params, loc) {
    for (const name of params) {
      if (this.scope.bindings.has(name)) this.fail(
        `duplicate declaration of '${name}'`,
        loc
      );
      const binding = new Binding(name, BindingKind.Param, loc, this.frame);
      this.scope.bindings.set(name, binding);
      this.frame.state.vars.add(binding);
    }
  }

  classTopStatements(classBody) {
    const body = classBody.body;
    return body.kind === 'ClassBlock' ? body.body : [body.stmt];
  }

  analyzeClassBody(classBody, classNode) {
    const savedFrame = this.frame;
    const savedScope = this.scope;
    const topScope = savedScope.top;
    const classCtx = new ClassContext();
    const frame = new Frame(FrameKind.ClassBody, topScope, classCtx);
    const scope = new ClassScope(topScope, frame, classCtx);
    this.frame = frame;
    this.scope = scope;
    const statements = this.classTopStatements(classBody);
    this.declareClassParams(classBody.params, scope, classCtx);
    this.collectClassMembers(statements, classCtx);
    this.hoistClassMembers(statements, scope, classCtx);
    let fallsThrough = true;
    let exitState = null;
    for (const stmt of statements) {
      const result = this.analyzeClassStatement(stmt);
      if (fallsThrough && !result.fallsThrough) {
        fallsThrough = false;
        exitState = this.frame.state.clone();
      }
    }
    if (fallsThrough) this.checkClassMembersAssigned(classCtx);
    else this.frame.state = exitState;
    this.frame = savedFrame;
    this.scope = savedScope;
  }

  recordAllMember(ctx, name, loc) {
    if (ctx.allMembers.has(name)) return;
    ctx.allMembers.add(name);
    ctx.memberLocs.set(name, loc);
  }

  declareClassParams(params, scope, classCtx) {
    for (const param of params) {
      if (scope.names.has(param.name)) this.fail(
        `duplicate declaration of '${param.name}'`,
        param.loc
      );
      scope.names.add(param.name);
      if (param.isDef) {
        const binding = new Binding(
          param.name,
          BindingKind.MemberVar,
          param.loc
        );
        classCtx.members.set(param.name, binding);
        this.recordAllMember(classCtx, param.name, param.loc);
        this.frame.state.members.add(param.name);
      } else {
        const binding = new Binding(
          param.name,
          BindingKind.Param,
          param.loc,
          this.frame
        );
        scope.bindings.set(param.name, binding);
        this.frame.state.vars.add(binding);
      }
    }
  }

  collectClassMembers(statements, classCtx) {
    for (const stmt of statements) {
      if (stmt.kind === 'VarDecl') {
        for (const item of stmt.items) this.recordAllMember(
          classCtx,
          item.name,
          item.loc
        );
      } else if (stmt.kind === 'ClassImportSingle') {
        this.recordAllMember(
          classCtx,
          stmt.module.names[stmt.module.names.length - 1],
          stmt.loc
        );
      } else if (stmt.kind === 'ClassImportMultiple') {
        for (const name of stmt.names) this.recordAllMember(
          classCtx,
          name,
          stmt.loc
        );
      }
    }
  }

  hoistClassMembers(statements, scope, classCtx) {
    for (const stmt of statements) {
      if (stmt.kind !== 'FuncDecl' && stmt.kind !== 'ClassDecl') continue;
      if (scope.names.has(stmt.name)) this.fail(
        `duplicate declaration of '${stmt.name}'`,
        stmt.loc
      );
      const kind = stmt.kind === 'FuncDecl'
        ? BindingKind.Method
        : BindingKind.MemberClass;
      const binding = new Binding(stmt.name, kind, stmt.loc);
      scope.names.add(stmt.name);
      classCtx.members.set(stmt.name, binding);
      this.recordAllMember(classCtx, stmt.name, stmt.loc);
      this.frame.state.members.add(stmt.name);
    }
  }

  analyzeClassStatement(stmt) {
    switch (stmt.kind) {
      case 'FuncDecl':
        this.analyzeFunction(stmt.body, stmt.loc, {
          selfClass: this.frame.classCtx,
          name: stmt.name,
          selfBinding: null,
        });
        return this.normalFlow();
      case 'ClassDecl':
        this.analyzeClassBody(stmt.body, stmt);
        return this.normalFlow();
      case 'VarDecl':
        this.analyzeClassMemberVars(stmt);
        return this.normalFlow();
      case 'ClassImportSingle':
        this.analyzeClassImportSingle(stmt);
        return this.normalFlow();
      case 'ClassImportMultiple':
        this.analyzeClassImportMultiple(stmt);
        return this.normalFlow();
      case 'InitBlock':
        return this.analyzeInitBlock(stmt);
      default:
        return this.analyzeStmt(stmt);
    }
  }

  analyzeClassMemberVars(stmt) {
    for (const item of stmt.items) {
      if (this.scope.names.has(item.name)) this.fail(
        `duplicate declaration of '${item.name}'`,
        item.loc
      );
      if (item.init) this.analyzeExpr(item.init);
      this.scope.names.add(item.name);
      this.frame.classCtx.members.set(
        item.name,
        new Binding(item.name, BindingKind.MemberVar, item.loc)
      );
      if (item.init) this.frame.state.members.add(item.name);
    }
  }

  analyzeInitBlock(stmt) {
    const savedScope = this.scope;
    this.scope = new Scope(ScopeKind.Init, savedScope, this.frame);
    const result = this.analyzeBlockContents(stmt.body);
    this.scope = savedScope;
    return result;
  }

  checkClassImportPath(qualifiedIden, isFrom) {
    const names = qualifiedIden.names;
    const loc = qualifiedIden.loc;
    const rootBinding = qualifiedIden.isGlobal
      ? this.globalScope.findBinding(names[0])
      : this.classImportBinding(names[0]);
    if (rootBinding) {
      if (rootBinding.kind !== BindingKind.Import
        || !rootBinding.moduleSymbol) return null;
      const rootModule = this.resolveAlias(rootBinding.moduleSymbol);
      const match = this.matchClassImportPath(rootModule, names, isFrom, loc);
      if (match) return match;
      this.fail(`module '${names[0]}' has no member '${names[1]}'`, loc);
    }

    const roots = qualifiedIden.isGlobal
      ? [this.globalScope.localModule(names[0])].filter(Boolean)
      : this.classImportModuleRoots(names[0]);
    let failure = null;
    for (const root of roots) {
      const match = this.matchClassImportPath(
        this.resolveAlias(root),
        names,
        isFrom,
        loc
      );
      if (match) return match;
      failure = root;
    }
    if (failure) this.fail(
      `module '${names[0]}' has no member '${names[1] ?? names[0]}'`,
      loc
    );
    this.fail(`undefined name '${names[0]}'`, loc);
    return null;
  }

  classImportBinding(name) {
    const member = this.frame.classCtx.members.get(name);
    if (member) return member;
    const local = this.scope.bindings.get(name);
    if (local) return local;
    return this.frame.topScope.findBinding(name);
  }

  classImportModuleRoots(name) {
    const roots = [];
    for (let scope = this.frame.topScope; scope; scope = scope.parentScope) {
      const root = scope.localModule(name);
      if (root && !roots.includes(root)) roots.push(root);
    }
    const global = this.globalScope.localModule(name);
    if (global && !roots.includes(global)) roots.push(global);
    return roots;
  }

  matchClassImportPath(rootModule, names, isFrom, loc) {
    let current = rootModule;
    const chain = [current];
    const exposures = [];
    this.ensureModuleAnalyzed(current, loc);
    for (let i = 1; i < names.length; i += 1) {
      const segment = names[i];
      const moduleScope = this.ensureModuleScope(current);
      const child = current.children.get(segment)
        ?? moduleScope.localModule(segment);
      if (child) {
        const concrete = this.resolveAlias(child);
        this.ensureModuleAnalyzed(concrete, loc);
        if (i === names.length - 1) this.failClassImportModule(
          names,
          isFrom,
          loc
        );
        exposures.push({ parent: current, name: segment, module: concrete });
        if (!chain.includes(concrete)) chain.push(concrete);
        current = concrete;
        continue;
      }
      const scope = this.moduleScopes.get(current);
      const binding = scope ? scope.localBinding(segment) : null;
      if (!binding) return null;
      if (binding.kind === BindingKind.Import && binding.moduleSymbol) {
        const concrete = this.resolveAlias(binding.moduleSymbol);
        this.ensureModuleAnalyzed(concrete, loc);
        if (i === names.length - 1) this.failClassImportModule(
          names,
          isFrom,
          loc
        );
        if (!chain.includes(concrete)) chain.push(concrete);
        current = concrete;
        continue;
      }
      if (binding.kind === BindingKind.Class
        || binding.kind === BindingKind.Func) {
        this.fail(
          `'${names.slice(0, i + 1).join('.')}' is not an instance object`,
          loc
        );
      }
      return { rootModule, initChain: this.buildInitChain(chain), exposures };
    }
    this.failClassImportModule(names, isFrom, loc);
    return null;
  }

  failClassImportModule(names, isFrom, loc) {
    const label = names.join('.');
    if (isFrom) this.fail(`cannot import from module '${label}'`, loc);
    this.fail(`module '${label}' cannot be imported`, loc);
  }

  analyzeClassImportSingle(stmt) {
    const names = stmt.module.names;
    const memberName = names[names.length - 1];
    if (this.scope.names.has(memberName)) this.fail(
      `duplicate declaration of '${memberName}'`,
      stmt.loc
    );
    const module = this.checkClassImportPath(stmt.module, false);
    this.scope.names.add(memberName);
    const binding = new Binding(memberName, BindingKind.MemberImport, stmt.loc);
    this.frame.classCtx.members.set(memberName, binding);
    this.frame.state.members.add(memberName);
    stmt.target = {
      kind: 'classImport',
      path: names,
      isGlobal: stmt.module.isGlobal,
      memberName,
      module
    };
  }

  analyzeClassImportMultiple(stmt) {
    const module = this.checkClassImportPath(stmt.module, true);
    for (const name of stmt.names) {
      if (this.scope.names.has(name)) this.fail(
        `duplicate declaration of '${name}'`,
        stmt.loc
      );
      this.scope.names.add(name);
      const binding = new Binding(name, BindingKind.MemberImport, stmt.loc);
      this.frame.classCtx.members.set(name, binding);
      this.frame.state.members.add(name);
    }
    stmt.target = {
      kind: 'classFrom',
      path: stmt.module.names,
      isGlobal: stmt.module.isGlobal,
      names: stmt.names,
      module,
    };
  }

  checkClassMembersAssigned(classCtx) {
    for (const name of classCtx.allMembers) {
      if (!this.frame.state.members.has(name)) {
        this.fail(
          `member '${name}' is not definitely assigned`,
          classCtx.memberLocs.get(name)
        );
      }
    }
  }

  resolveName(name, loc) {
    let scope = this.scope;
    for (;;) {
      const binding = scope.bindings.get(name);
      if (binding) return binding;
      if (scope.kind === ScopeKind.Func && scope.selfBinding?.name === name)
        return scope.selfBinding;
      if (scope.kind === ScopeKind.Class) {
        const member = scope.classCtx.members.get(name);
        if (member) return member;
      }
      if (scope.kind === ScopeKind.Top) {
        const found = scope.findBinding(name);
        if (found) return found;
        this.fail(`undefined name '${name}'`, loc);
      }
      scope = scope.parent;
    }
  }

  requireSelf(loc) {
    if (!this.frame.classCtx) {
      this.fail("'self' is only available inside a class body or method", loc);
    }
  }

  checkReadBinding(binding, loc) {
    switch (binding.kind) {
      case BindingKind.Func:
      case BindingKind.Class:
      case BindingKind.Method:
      case BindingKind.MemberClass:
        return;
      case BindingKind.MemberVar:
      case BindingKind.MemberImport:
        if (this.frame.kind === FrameKind.ClassBody
          && !this.frame.state.members.has(binding.name)) {
          this.fail(`member '${binding.name}' is not definitely assigned`, loc);
        }
        return;
      default:
        if (binding.owner === this.frame) {
          if (!this.frame.state.vars.has(binding)) {
            this.fail(
              `variable '${binding.name}' is not definitely assigned`,
              loc
            );
          }
          return;
        }
        // 顶层读取来自导入文件单元的变量时同样要求文件初始化后已确定赋值。
        if (this.frame.kind === FrameKind.Top
          && binding.owner?.kind === FrameKind.Top
          && !this.frame.state.vars.has(binding)
          && !binding.owner.state.vars.has(binding)) {
          this.fail(
            `variable '${binding.name}' is not definitely assigned`,
            loc
          );
        }
    }
  }

  checkMemberRead(name, loc) {
    if (this.frame.kind !== FrameKind.ClassBody) return;
    const ctx = this.frame.classCtx;
    if (ctx.allMembers.has(name) && !this.frame.state.members.has(name)) {
      this.fail(`member '${name}' is not definitely assigned`, loc);
    }
  }

  markVarAssigned(binding) {
    if (binding.owner === this.frame || this.frame.kind === FrameKind.Top) {
      this.frame.state.vars.add(binding);
    }
  }

  markMemberAssigned(name) {
    if (this.frame.kind !== FrameKind.ClassBody) return;
    if (this.frame.classCtx.allMembers.has(name)) this.frame.state.members
      .add(name);
  }

  analyzeExpr(node) {
    switch (node.kind) {
      case 'Identifier': {
        const binding = this.resolveName(node.name, node.loc);
        this.checkReadBinding(binding, node.loc);
        return;
      }
      case 'Self':
        this.requireSelf(node.loc);
        return;
      case 'MemberAccess':
        if (node.object === null) {
          this.requireSelf(node.loc);
          this.checkMemberRead(node.name, node.loc);
        } else if (node.object.kind === 'GlobalRoot') {
          const binding = this.globalScope.findBinding(node.name);
          if (!binding) this.fail(`undefined name '${node.name}'`, node.loc);
          this.checkReadBinding(binding, node.loc);
        } else {
          this.analyzeExpr(node.object);
          if (node.object.kind === 'Self') this.checkMemberRead(
            node.name,
            node.loc
          );
          this.checkModuleMemberAccess(node);
        }
        return;
      case 'GlobalRoot':
        return;
      case 'IndexAccess':
        this.analyzeExpr(node.object);
        this.analyzeExpr(node.index);
        return;
      case 'Call':
        this.analyzeExpr(node.callee);
        this.analyzeExprList(node.args);
        return;
      case 'New':
        this.analyzeExpr(node.object);
        this.analyzeExprList(node.args);
        return;
      case 'ExceptionCheck':
        this.analyzeExpr(node.target);
        return;
      case 'Binary':
        this.analyzeBinary(node);
        return;
      case 'Unary':
        this.analyzeExpr(node.operand);
        return;
      case 'Assign':
        this.analyzeAssign(node);
        return;
      case 'ArrayLiteral':
        this.analyzeExpr(node.size);
        return;
      case 'ListLiteral':
        this.analyzeExprList(node.elements);
        return;
      case 'Group':
        this.analyzeExpr(node.expression);
        return;
      case 'AnonFunc':
        this.analyzeFunction(
          node.body,
          node.loc,
          { selfClass: null, name: null, selfBinding: null }
        );
        return;
      case 'AnonClass':
        this.analyzeClassBody(node.body, node);
        return;
      case 'NativeCall':
        this.analyzeExprList(node.args);
        return;
      case 'IntLiteral':
        if (node.value === null) this.fail(
          `integer literal '${node.raw}' is out of range`,
          node.loc
        );
        return;
      case 'FloatLiteral':
      case 'StringLiteral':
      case 'BoolLiteral':
      case 'UnitLiteral':
        return;
      default:
        throw new Error(`unexpected expression ${node.kind}`);
    }
  }

  analyzeExprList(list) {
    for (const item of list) this.analyzeExpr(item);
  }

  analyzeBinary(node) {
    if (node.op !== '&&' && node.op !== '||') {
      this.analyzeExpr(node.left);
      this.analyzeExpr(node.right);
      return;
    }
    this.analyzeExpr(node.left);
    const leftState = this.frame.state;
    this.frame.state = leftState.clone();
    this.analyzeExpr(node.right);
    this.frame.state = leftState;
  }

  checkModuleMemberAccess(node) {
    const parentModule = this.moduleFromExpression(node.object);
    if (!parentModule) return;
    const scope = this.ensureModuleScope(parentModule);
    if (scope.localBinding(node.name)) return;
    const child = parentModule.children.get(node.name)
      ?? scope.localModule(node.name);
    if (!child) {
      this.fail(
        `module '${
          this.modulePathLabel(node.object)
        }' has no member '${node.name}'`,
        node.loc
      );
    }
    const exposed = this.scope.top.moduleExposures.get(parentModule)
      ?.has(node.name);
    if (!exposed) {
      this.fail(
        `module '${
          this.modulePathLabel(node.object)
        }.${node.name}' is not imported`,
        node.loc
      );
    }
  }

  moduleFromExpression(node) {
    if (node.kind === 'Identifier') {
      const binding = this.resolveName(node.name, node.loc);
      return binding.kind === BindingKind.Import && binding.moduleSymbol
        ? this.resolveAlias(binding.moduleSymbol)
        : null;
    }
    if (node.kind !== 'MemberAccess' || node.object === null) return null;
    if (node.object.kind === 'GlobalRoot') {
      const binding = this.globalScope.findBinding(node.name);
      return binding?.kind === BindingKind.Import && binding.moduleSymbol
        ? this.resolveAlias(binding.moduleSymbol)
        : null;
    }
    const parentModule = this.moduleFromExpression(node.object);
    if (!parentModule) return null;
    const scope = this.ensureModuleScope(parentModule);
    const child = parentModule.children.get(node.name)
      ?? scope.localModule(node.name);
    if (child) return this.resolveAlias(child);
    const binding = scope.localBinding(node.name);
    return binding?.kind === BindingKind.Import && binding.moduleSymbol
      ? this.resolveAlias(binding.moduleSymbol)
      : null;
  }

  modulePathLabel(node) {
    if (node.kind === 'Identifier') return node.name;
    if (node.kind === 'MemberAccess' && node.object?.kind === 'GlobalRoot') {
      return node.name;
    }
    if (node.kind === 'MemberAccess' && node.object !== null) {
      return `${this.modulePathLabel(node.object)}.${node.name}`;
    }
    if (node.kind === 'MemberAccess' && node.object === null) return node.name;
    return '<module>';
  }

  flattenTarget(node) {
    switch (node.kind) {
      case 'Identifier':
        return {
          base: { type: 'ident', name: node.name, loc: node.loc },
          postfixes: []
        };
      case 'GlobalRoot':
        return { base: { type: 'globalRoot', loc: node.loc }, postfixes: [] };
      case 'Self':
        return { base: { type: 'self', loc: node.loc }, postfixes: [] };
      case 'MemberAccess':
        if (node.object === null) {
          return {
            base: { type: 'member', name: node.name, loc: node.loc },
            postfixes: []
          };
        }
        if (node.object.kind === 'GlobalRoot') {
          return {
            base: { type: 'globalIdent', name: node.name, loc: node.loc },
            postfixes: []
          };
        }
        return this.appendTargetPostfix(node.object, {
          type: 'member',
          name: node.name,
          loc: node.loc
        });
      case 'IndexAccess':
        return this.appendTargetPostfix(node.object, {
          type: 'index',
          index: node.index,
          loc: node.loc
        });
      case 'ExceptionCheck':
        return this.appendTargetPostfix(node.target, {
          type: 'check',
          loc: node.loc
        });
      default:
        throw new Error(`unexpected assignment target ${node.kind}`);
    }
  }

  appendTargetPostfix(object, postfix) {
    const flat = this.flattenTarget(object);
    flat.postfixes.push(postfix);
    return flat;
  }

  analyzeAssign(node) {
    const { base, postfixes } = this.flattenTarget(node.target);
    const isSimple = node.op === '=';
    const isLogical = node.op === '&&=' || node.op === '||=';
    let position = this.analyzeTargetBase(base, postfixes, isSimple);
    for (const postfix of postfixes) position = this.applyTargetPostfix(
      position,
      postfix
    );
    if (!isSimple && position.type === 'selfMember') {
      this.checkMemberRead(position.name, node.target.loc);
    }
    if (isLogical) {
      const leftState = this.frame.state;
      this.frame.state = leftState.clone();
      this.analyzeExpr(node.value);
      this.frame.state = leftState;
    } else {
      this.analyzeExpr(node.value);
    }
    if (position.type === 'var') this.markVarAssigned(position.binding);
    else if (position.type === 'selfMember') this.markMemberAssigned(
      position.name
    );
  }

  analyzeTargetBase(base, postfixes, isSimple) {
    if (base.type === 'ident' || base.type === 'globalIdent') {
      const binding = base.type === 'globalIdent'
        ? this.globalScope.findBinding(base.name)
        : this.resolveName(base.name, base.loc);
      if (!binding) this.fail(`undefined name '${base.name}'`, base.loc);
      if (binding.kind === BindingKind.Func
        || binding.kind === BindingKind.Class) {
        this.fail(`cannot assign to '${base.name}'`, base.loc);
      }
      const needsRead = postfixes.length > 0 || !isSimple;
      if (MEMBER_KINDS.has(binding.kind)) {
        if (needsRead) this.checkMemberRead(binding.name, base.loc);
        return { type: 'selfMember', name: binding.name };
      }
      if (needsRead) this.checkReadBinding(binding, base.loc);
      return { type: 'var', binding };
    }
    if (base.type === 'self') {
      this.requireSelf(base.loc);
      const hasPosition = postfixes.some(
        (postfix) => postfix.type === 'member' || postfix.type === 'index'
      );
      if (!hasPosition) this.fail("cannot assign to 'self'", base.loc);
      return { type: 'self' };
    }
    this.requireSelf(base.loc);
    if (postfixes.length > 0 || !isSimple) this.checkMemberRead(
      base.name,
      base.loc
    );
    return { type: 'selfMember', name: base.name };
  }

  applyTargetPostfix(position, postfix) {
    if (postfix.type === 'member') {
      if (position.type === 'selfMember') this.checkMemberRead(
        position.name,
        postfix.loc
      );
      return position.type === 'self'
        ? { type: 'selfMember', name: postfix.name }
        : { type: 'other' };
    }
    if (postfix.type === 'index') {
      if (position.type === 'selfMember') this.checkMemberRead(
        position.name,
        postfix.loc
      );
      this.analyzeExpr(postfix.index);
      return { type: 'other' };
    }
    if (position.type === 'selfMember') this.checkMemberRead(
      position.name,
      postfix.loc
    );
    return position;
  }
}
