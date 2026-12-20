import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SourceLocation,
  SourceManager,
  Diagnostic
} from '../src/diagnostics.mjs';
import { Parser, parseIntLiteral } from '../src/parser.mjs';
import { ParseError } from '../src/diagnostics.mjs';

function parse(source) {
  return new Parser('test.stm', source).parseProgram();
}

function parseError(source) {
  try {
    parse(source);
  } catch (error) {
    assert.ok(error instanceof ParseError, `expected ParseError, got ${error}`);
    return error;
  }
  assert.fail('expected parse error');
}

test.describe('parser', () => {
  test('module sugar expands into nested modules and aliases', () => {
    const program = parse('module a.b.c { def v = 1; }');
    const decl = program.body[0];
    assert.equal(decl.kind, 'ModuleDecl');
    assert.deepEqual(decl.names.map((n) => n.names), [['a', 'b', 'c']]);
    assert.equal(decl.body.body.length, 1);

    const multi = parse('module X, Y { def w = 2; }').body[0];
    assert.deepEqual(multi.names.map((n) => n.names), [['X'], ['Y']]);

    const alias = parse('module P = Q = X;').body[0];
    assert.equal(alias.kind, 'ModuleExpr');
    assert.deepEqual(alias.target.names, ['P']);
    assert.deepEqual(alias.sources.map((n) => n.names), [['Q'], ['X']]);
  });

  test('class imports parse as single and multiple imports', () => {
    const decl = parse(
      'class C() { import a.b.c; from a.b import x, y; }',
    ).body[0];
    const [single, multiple] = decl.body.body.body;
    assert.equal(single.kind, 'ClassImportSingle');
    assert.deepEqual(single.module.names, ['a', 'b', 'c']);
    assert.equal(multiple.kind, 'ClassImportMultiple');
    assert.deepEqual(multiple.module.names, ['a', 'b']);
    assert.deepEqual(multiple.names, ['x', 'y']);
  });

  test('comparison chains are syntax errors', () => {
    parseError('def x = 1 < 2 < 3;');
    parseError('def x = 1 == 2 == 3;');
    const expr = parse('def x = 1 < 2 == 3;').body[0].items[0].init;
    assert.equal(expr.kind, 'Binary');
    assert.equal(expr.op, '==');
    assert.equal(expr.left.op, '<');
  });

  test('assignment is right associative with valid lvalues', () => {
    const chain = parse('a = b = 2;').body[0].expression;
    assert.equal(chain.kind, 'Assign');
    assert.equal(chain.value.kind, 'Assign');
    parseError('f().x = 1;');
    parseError('make()[0] = 5;');
    parseError('C.new().x = 1;');
    const target = parse('a.b[0].c = 1;').body[0].expression.target;
    assert.equal(target.kind, 'MemberAccess');
    assert.equal(target.object.kind, 'IndexAccess');
  });

  test('error checks and .new combine as postfix operators', () => {
    const qq = parse('a??;').body[0].expression;
    assert.equal(qq.kind, 'ExceptionCheck');
    assert.equal(qq.target.kind, 'ExceptionCheck');

    const qdot = parse('a?.b;').body[0].expression;
    assert.equal(qdot.kind, 'MemberAccess');
    assert.equal(qdot.object.kind, 'ExceptionCheck');

    const qassign = parse('a?[0] = 1;').body[0].expression;
    assert.equal(qassign.target.kind, 'IndexAccess');
    assert.equal(qassign.target.object.kind, 'ExceptionCheck');

    const call = parse('C.new()(x);').body[0].expression;
    assert.equal(call.kind, 'Call');
    assert.equal(call.callee.kind, 'New');
    assert.equal(call.callee.args.length, 0);

    const bare = parse('C.new;').body[0].expression;
    assert.equal(bare.kind, 'New');
    assert.equal(bare.args.length, 0);

    const withArgs = parse('C.new(1, 2);').body[0].expression;
    assert.equal(withArgs.kind, 'New');
    assert.equal(withArgs.args.length, 2);
  });

  test('power binds tighter than unary minus', () => {
    const neg = parse('def x = -2 ** 2;').body[0].items[0].init;
    assert.equal(neg.kind, 'Unary');
    assert.equal(neg.op, '-');
    assert.equal(neg.operand.kind, 'Binary');
    assert.equal(neg.operand.op, '**');
  });

  test('dangling else binds to the nearest if', () => {
    const outer = parse('if a: if b: x; else: y;').body[0];
    assert.equal(outer.alternate, null);
    const inner = outer.consequent.stmt;
    assert.equal(inner.kind, 'IfStmt');
    assert.ok(inner.alternate);
  });

  test('single statement blocks and standalone blocks', () => {
    const single = parse('if x: y;').body[0].consequent;
    assert.equal(single.kind, 'SingleStmtBlock');
    parseError('{ def z = 1; }');
  });

  test('keywords and @ identifiers', () => {
    const ident = parse('def @is_error = 1;').body[0].items[0].name;
    assert.equal(ident, '@is_error');
    parseError('def @if = 1;');
    parseError('def native = 1;');
    parseError('x.native;');
    parseError('def global = 1;');
    parseError('x.global;');
    parseError('global;');
  });

  test('global qualifier and global_access', () => {
    const access = parse('global.value;').body[0].expression;
    assert.equal(access.kind, 'MemberAccess');
    assert.equal(access.name, 'value');
    assert.equal(access.object.kind, 'GlobalRoot');

    const nested = parse('global.app.tools;').body[0].expression;
    assert.equal(nested.kind, 'MemberAccess');
    assert.equal(nested.name, 'tools');
    assert.equal(nested.object.kind, 'MemberAccess');
    assert.equal(nested.object.object.kind, 'GlobalRoot');

    const target = parse('global.value = 1;').body[0].expression.target;
    assert.equal(target.kind, 'MemberAccess');
    assert.equal(target.object.kind, 'GlobalRoot');

    const importNode = parse('import global.env.cfg;').body[0].source;
    assert.equal(importNode.kind, 'QualifiedIden');
    assert.equal(importNode.isGlobal, true);
    assert.deepEqual(importNode.names, ['env', 'cfg']);

    const alias = parse('module first = second = global.shared;').body[0];
    assert.equal(alias.sources[1].isGlobal, true);
    assert.equal(alias.target.isGlobal, false);
    assert.equal(parse('module global.c {}').body[0].names[0].isGlobal, true);

    const classImport = parse(
      'class C() { import global.env.cfg; from global.env.cfg import x; }',
    ).body[0];
    assert.equal(classImport.body.body.body[0].module.isGlobal, true);
    assert.equal(classImport.body.body.body[1].module.isGlobal, true);

    const identifier = parse('globalx;').body[0].expression;
    assert.equal(identifier.kind, 'Identifier');
    assert.equal(identifier.name, 'globalx');
  });

  test('literal lexical rules', () => {
    for (const bad of ['1e5;', '.5;', '1.;', '012;', '1_000;']) parseError(bad);
    const values = parse(
      'def a = 0x2A; def b = 0o52; def c = 0b101010; def d = 1.5e2;',
    ).body;
    assert.equal(values[0].items[0].init.value, 42n);
    assert.equal(values[1].items[0].init.value, 42n);
    assert.equal(values[2].items[0].init.value, 42n);
    assert.equal(values[3].items[0].init.value, 150);
    assert.equal(parseIntLiteral('9223372036854775808'), null);
  });

  test('syntax errors report exact line and column', () => {
    const error = parseError('def x = ;');
    assert.equal(error.diagnostic.loc.line, 1);
    assert.equal(error.diagnostic.loc.col, 9);
    assert.equal(error.exitCode, 2);
  });

  test('line and column tracking follows newlines and code points', () => {
    for (const newline of ['\n', '\r\n', '\r']) {
      assert.throws(
        () => parse(`println("𠀀");${newline}def = 1;`),
        (error) => {
          assert.equal(error.diagnostic.loc.line, 2);
          assert.equal(error.diagnostic.loc.col, 5);
          return true;
        },
      );
    }

    assert.throws(
      () => parse('println("𠀀"); def = 1;'),
      (error) => {
        assert.equal(error.diagnostic.loc.col, 19);
        return true;
      },
    );
  });

  test('return and panic parse in the grammar and are rejected later', () => {
    assert.equal(parse('return 1;').body[0].kind, 'ReturnStmt');
    assert.equal(parse('break;').body[0].kind, 'BreakStmt');
    parseError('panic("x");');
    parseError('native();');
  });

  test('three-line diagnostic format', () => {
    const loc = new SourceLocation('demo.stm', 2, 9, 12);
    const sourceManager = new SourceManager();
    sourceManager.add('demo.stm', 'def x;\nprintln(x);\n');
    const text = Diagnostic.error(
      "variable 'x' is not definitely assigned",
      loc,
    ).format(sourceManager);
    assert.equal(
      text,
      "demo.stm:2:9: error: variable 'x' is not definitely assigned\n" +
      '2 | println(x);\n' +
      '  |         ^',
    );
  });
});
