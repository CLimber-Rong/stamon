// 手写 PEG 递归下降解析器：逐条对应 spec/grammar/grammar.peggy。
// 规则名与文法一致；有序选择用异常回溯；产生与 peggy 动作等价的 AST。
// 所有节点附带 loc（该节点起始记号的位置），供诊断定位。

import { Node } from './ast.mjs';
import { ParseError, Diagnostic, SourceLocation } from './diagnostics.mjs';

const KEYWORDS = new Set([
  'break', 'class', 'continue', 'def', 'elif', 'else', 'for', 'from',
  'func', 'if', 'import', 'init', 'in', 'module', 'native', 'new',
  'panic', 'return', 'while', 'true', 'false', 'unit', 'self', 'global',
]);

const IDENT_CHAR = /[A-Za-z0-9_]/;
const IDENT_START = /[A-Za-z_]/;

class Backtrack extends Error {}

export class Parser {
  constructor(file, text) {
    this.file = file;
    this.text = text;
    this.pos = 0;
    this.lineStarts = [0];
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '\r') {
        if (text[i + 1] === '\n') i += 1;
        this.lineStarts.push(i + 1);
      } else if (text[i] === '\n') {
        this.lineStarts.push(i + 1);
      }
    }
    this.furthest = 0;
  }

  loc(offset = this.pos) {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    const lineOffset = this.lineStarts[lo];
    const col = Array.from(this.text.slice(lineOffset, offset)).length + 1;
    return new SourceLocation(this.file, lo + 1, col, offset);
  }

  eof() {
    return this.pos >= this.text.length;
  }

  peek(str) {
    return this.text.startsWith(str, this.pos);
  }

  // 记录最远的失败位置，用于报告语法错误位置。
  fail() {
    if (this.pos > this.furthest) this.furthest = this.pos;
    throw new Backtrack();
  }

  // 有序选择：按顺序尝试，第一个成功者胜出；失败则恢复到起点。
  choice(...thunks) {
    const start = this.pos;
    for (const thunk of thunks) {
      try {
        return thunk();
      } catch (err) {
        if (!(err instanceof Backtrack)) throw err;
        this.pos = start;
      }
    }
    this.pos = start;
    throw new Backtrack();
  }

  optional(thunk) {
    const start = this.pos;
    try {
      return thunk();
    } catch (err) {
      if (!(err instanceof Backtrack)) throw err;
      this.pos = start;
      return null;
    }
  }

  many(thunk) {
    const items = [];
    for (;;) {
      const start = this.pos;
      try {
        items.push(thunk());
      } catch (err) {
        if (!(err instanceof Backtrack)) throw err;
        this.pos = start;
        return items;
      }
    }
  }

  lit(str) {
    if (!this.peek(str)) this.fail();
    this.pos += str.length;
  }

  // 跳过空白与行注释（对应文法 `_`）。
  skip() {
    for (;;) {
      const ch = this.text[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        this.pos += 1;
      } else if (this.peek('//')) {
        while (this.pos < this.text.length && this.text[this.pos] !== '\n'
          && this.text[this.pos] !== '\r') {
          this.pos += 1;
        }
      } else {
        return;
      }
    }
  }

  // 词法规则：关键字、标识符、数值与字符串字面量。
  isKeywordAt(word) {
    if (!this.peek(word)) return false;
    const after = this.text[this.pos + word.length];
    return after === undefined || !IDENT_CHAR.test(after);
  }

  keyword(word) {
    if (!this.isKeywordAt(word)) this.fail();
    this.pos += word.length;
  }

  // IDEN = "@"? !(KEYWORD_SET IDEN_BOUNDARY) [A-Za-z_] [A-Za-z0-9_]*
  iden() {
    const start = this.pos;
    let p = this.pos;
    const at = this.text[p] === '@';
    if (at) p += 1;
    const first = this.text[p];
    if (first === undefined || !IDENT_START.test(first)) {
      this.pos = start;
      this.fail();
    }
    p += 1;
    while (p < this.text.length && IDENT_CHAR.test(this.text[p])) p += 1;
    const word = this.text.slice(start, p);
    if (KEYWORDS.has(at ? word.slice(1) : word)) {
      this.pos = start;
      this.fail();
    }
    this.pos = p;
    return word;
  }

  // INT = HEX / BIN / OCT / DEC（按文法顺序）
  intLiteral() {
    const rest = this.text.slice(this.pos);
    const match = /^0[xX][0-9A-Fa-f]+|^0[bB][01]+|^0[oO][0-7]+|^0|^[1-9][0-9]*/
      .exec(rest);
    if (!match) this.fail();
    this.pos += match[0].length;
    return match[0];
  }

  floatLiteral() {
    const rest = this.text.slice(this.pos);
    const match = /^[0-9]+\.[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(rest);
    if (!match) this.fail();
    this.pos += match[0].length;
    return match[0];
  }

  stringLiteral() {
    const start = this.pos;
    const text = this.text;
    if (text[this.pos] !== '"') this.fail();
    let p = this.pos + 1;
    for (;;) {
      const ch = text[p];
      if (ch === undefined || ch === '\n' || ch === '\r') {
        this.pos = start;
        this.fail();
      }
      if (ch === '"') {
        this.pos = p + 1;
        return text.slice(start, this.pos);
      }
      if (ch !== '\\') {
        p += 1;
        continue;
      }
      p = this.skipEscape(p + 1, start);
    }
  }

  // 校验从 p 开始的转义序列，返回其后位置。
  skipEscape(p, start) {
    const text = this.text;
    const esc = text[p];
    if (esc === undefined) {
      this.pos = start;
      this.fail();
    }
    if ("'\"?\\abfnrtv".includes(esc)) return p + 1;
    if (/[0-7]/.test(esc)) {
      let q = p + 1;
      for (
        let k = 0;
        k < 2 && q < text.length && /[0-7]/.test(text[q]);
        k += 1
      ) q += 1;
      return q;
    }
    if (esc === 'x') {
      let q = p + 1;
      if (q >= text.length || !/[0-9A-Fa-f]/.test(text[q])) {
        this.pos = start;
        this.fail();
      }
      while (q < text.length && /[0-9A-Fa-f]/.test(text[q])) q += 1;
      this.checkCodePoint(parseInt(text.slice(p + 1, q), 16), start);
      return q;
    }
    if (esc === 'u' || esc === 'U') {
      const need = esc === 'u' ? 4 : 8;
      let q = p + 1;
      for (let k = 0; k < need; k += 1) {
        if (q >= text.length || !/[0-9A-Fa-f]/.test(text[q])) {
          this.pos = start;
          this.fail();
        }
        q += 1;
      }
      this.checkCodePoint(parseInt(text.slice(p + 1, q), 16), start);
      return q;
    }
    this.pos = start;
    this.fail();
  }

  // 转义按 Unicode 码点解释，超出 0x10FFFF 的码点不是合法字符。
  checkCodePoint(codePoint, start) {
    if (codePoint > 0x10ffff) {
      this.pos = start;
      this.fail();
    }
  }

  // 把字符串字面量（含引号与转义）解码为实际字符串。
  static decodeString(raw) {
    const simple = {
      "'": "'", '"': '"', '?': '?', '\\': '\\',
      a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
    };
    const body = raw.slice(1, -1);
    let out = '';
    let i = 0;
    while (i < body.length) {
      if (body[i] !== '\\') {
        out += body[i];
        i += 1;
        continue;
      }
      i += 1;
      const esc = body[i];
      if (esc in simple) {
        out += simple[esc];
        i += 1;
      } else if (/[0-7]/.test(esc)) {
        let digits = '';
        for (
          let k = 0;
          k < 3 && i < body.length && /[0-7]/.test(body[i]);
          k += 1
        ) {
          digits += body[i];
          i += 1;
        }
        out += String.fromCodePoint(parseInt(digits, 8));
      } else if (esc === 'x') {
        i += 1;
        let digits = '';
        while (i < body.length && /[0-9A-Fa-f]/.test(body[i])) {
          digits += body[i];
          i += 1;
        }
        out += String.fromCodePoint(parseInt(digits, 16));
      } else {
        const need = esc === 'u' ? 4 : 8;
        i += 1;
        out += String.fromCodePoint(parseInt(body.slice(i, i + need), 16));
        i += need;
      }
    }
    return out;
  }

  // 语法规则：按 grammar.peggy 的结构逐层下降。
  parseProgram() {
    try {
      this.skip();
      const body = this.many(() => this.parseStatement());
      this.skip();
      if (!this.eof()) this.fail();
      return new Node(
        'Program',
        new SourceLocation(this.file, 1, 1, 0),
        { body }
      );
    } catch (err) {
      if (!(err instanceof Backtrack)) throw err;
      const offset = Math.min(this.furthest, this.text.length);
      const message = offset >= this.text.length
        ? 'syntax error, unexpected end of input'
        : 'syntax error, unexpected token';
      throw new ParseError(Diagnostic.error(message, this.loc(offset)));
    }
  }

  parseStatement() {
    this.skip();
    return this.choice(
      () => this.parseImport(),
      () => this.parseModuleStmt(),
      () => this.parseBlockStmt(),
    );
  }

  parseBlockStmt() {
    this.skip();
    return this.choice(
      () => this.parseClassDecl(),
      () => this.parseFuncDecl(),
      () => this.parseVarDecl(),
      () => this.parseIfStmt(),
      () => this.parseWhileStmt(),
      () => this.parseForStmt(),
      () => this.parseBreakStmt(),
      () => this.parseContinueStmt(),
      () => this.parsePanicStmt(),
      () => this.parseReturnStmt(),
      () => this.parseEmptyStmt(),
      () => this.parseExprStmt(),
    );
  }

  parseImport() {
    this.skip();
    const start = this.pos;
    this.keyword('import');
    this.skip();
    const source = this.choice(
      () => {
        const s = this.pos;
        const raw = this.stringLiteral();
        this.skip();
        return new Node('StringLiteral', this.loc(s), {
          raw,
          value: Parser.decodeString(raw),
        });
      },
      () => this.parseQualifiedIden(),
    );
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('Import', this.loc(start), { source });
  }

  parseModuleStmt() {
    this.skip();
    return this.choice(
      () => this.parseModuleDecl(),
      () => this.parseModuleExpr()
    );
  }

  parseModuleDecl() {
    this.skip();
    const start = this.pos;
    this.keyword('module');
    this.skip();
    const first = this.parseQualifiedIden();
    const rest = this.many(() => {
      this.skip();
      this.lit(',');
      this.skip();
      return this.parseQualifiedIden();
    });
    this.skip();
    const body = this.parseModuleBody();
    this.skip();
    return new Node(
      'ModuleDecl',
      this.loc(start),
      { names: [first, ...rest], body }
    );
  }

  parseModuleExpr() {
    this.skip();
    const start = this.pos;
    this.keyword('module');
    this.skip();
    const target = this.parseQualifiedIden();
    this.skip();
    this.lit('=');
    this.skip();
    const first = this.parseQualifiedIden();
    const rest = this.many(() => {
      this.skip();
      this.lit('=');
      this.skip();
      return this.parseQualifiedIden();
    });
    this.skip();
    this.lit(';');
    this.skip();
    return new Node(
      'ModuleExpr',
      this.loc(start),
      { target, sources: [first, ...rest] }
    );
  }

  parseModuleBody() {
    this.skip();
    const start = this.pos;
    this.lit('{');
    this.skip();
    const body = this.many(() => this.parseStatement());
    this.skip();
    this.lit('}');
    this.skip();
    return new Node('ModuleBody', this.loc(start), { body });
  }

  parseClassDecl() {
    this.skip();
    const start = this.pos;
    this.keyword('class');
    this.skip();
    const name = this.iden();
    this.skip();
    const body = this.parseClassBody();
    this.skip();
    return new Node('ClassDecl', this.loc(start), { name, body });
  }

  parseClassBody() {
    this.skip();
    const start = this.pos;
    const params = this.optional(() => {
      this.lit('(');
      this.skip();
      const p = this.optional(() => this.parseClassInitParamList());
      this.skip();
      this.lit(')');
      this.skip();
      return p === null ? [] : p;
    });
    const body = this.choice(
      () => {
        this.lit('{');
        this.skip();
        const stmts = this.many(() => this.parseClassBodyStmt());
        this.skip();
        this.lit('}');
        this.skip();
        return new Node('ClassBlock', this.loc(start), { body: stmts });
      },
      () => {
        this.lit(':');
        this.skip();
        const stmt = this.parseClassBodyStmt();
        return new Node('ClassSingle', this.loc(start), { stmt });
      },
    );
    return new Node('ClassBody', this.loc(start), {
      params: params === null ? [] : params,
      body,
    });
  }

  parseClassInitParamList() {
    this.skip();
    const first = this.parseClassInitParamItem();
    const rest = this.many(() => {
      this.skip();
      this.lit(',');
      this.skip();
      return this.parseClassInitParamItem();
    });
    this.skip();
    return [first, ...rest];
  }

  parseClassInitParamItem() {
    this.skip();
    const start = this.pos;
    const hasDef = this.optional(() => {
      this.keyword('def');
      this.skip();
      return true;
    });
    this.skip();
    const name = this.iden();
    this.skip();
    return new Node(
      'ClassInitParam',
      this.loc(start),
      { name, isDef: hasDef !== null }
    );
  }

  parseClassBodyStmt() {
    this.skip();
    return this.choice(
      () => this.parseClassImportStmt(),
      () => this.parseBlockStmt(),
      () => {
        const start = this.pos;
        this.keyword('init');
        this.skip();
        const body = this.parseBlock();
        return new Node('InitBlock', this.loc(start), { body });
      },
    );
  }

  parseClassImportStmt() {
    this.skip();
    return this.choice(
      () => this.parseClassImportSingle(),
      () => this.parseClassImportMultiple(),
    );
  }

  parseClassImportSingle() {
    this.skip();
    const start = this.pos;
    this.keyword('import');
    this.skip();
    const module = this.parseQualifiedIden();
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('ClassImportSingle', this.loc(start), { module });
  }

  parseClassImportMultiple() {
    this.skip();
    const start = this.pos;
    this.keyword('from');
    this.skip();
    const module = this.parseQualifiedIden();
    this.skip();
    this.keyword('import');
    this.skip();
    const names = this.parseIdentifierList();
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('ClassImportMultiple', this.loc(start), { module, names });
  }

  parseVarDecl() {
    this.skip();
    const start = this.pos;
    this.keyword('def');
    this.skip();
    const first = this.parseVarItem();
    const rest = this.many(() => {
      this.skip();
      this.lit(',');
      this.skip();
      return this.parseVarItem();
    });
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('VarDecl', this.loc(start), { items: [first, ...rest] });
  }

  parseVarItem() {
    this.skip();
    const start = this.pos;
    const name = this.iden();
    this.skip();
    const init = this.optional(() => {
      this.lit('=');
      this.skip();
      const value = this.parseExpression();
      this.skip();
      return value;
    });
    this.skip();
    return new Node('VarItem', this.loc(start), { name, init });
  }

  parseFuncDecl() {
    this.skip();
    const start = this.pos;
    this.keyword('func');
    this.skip();
    const name = this.iden();
    this.skip();
    const body = this.choice(
      () => this.parseFuncBlockBody(),
      () => {
        const e = this.parseFuncExprBody();
        this.skip();
        this.lit(';');
        this.skip();
        return e;
      },
    );
    this.skip();
    return new Node('FuncDecl', this.loc(start), { name, body });
  }

  parseParams() {
    return this.optional(() => {
      this.lit('(');
      this.skip();
      const p = this.optional(() => this.parseIdentifierList());
      this.skip();
      this.lit(')');
      this.skip();
      return p === null ? [] : p;
    });
  }

  parseFuncBlockBody() {
    this.skip();
    const start = this.pos;
    const params = this.parseParams();
    const body = this.parseBlock();
    this.skip();
    return new Node('FuncBlockBody', this.loc(start), {
      params: params === null ? [] : params,
      body,
    });
  }

  parseFuncExprBody() {
    this.skip();
    const start = this.pos;
    const params = this.parseParams();
    this.lit('=>');
    this.skip();
    const expression = this.parseExpression();
    this.skip();
    return new Node('FuncExprBody', this.loc(start), {
      params: params === null ? [] : params,
      expression,
    });
  }

  parseBlock() {
    return this.choice(
      () => this.parseMultiStmtBlock(),
      () => this.parseSingleStmtBlock()
    );
  }

  parseMultiStmtBlock() {
    this.skip();
    const start = this.pos;
    this.lit('{');
    this.skip();
    const body = this.many(() => this.parseBlockStmt());
    this.skip();
    this.lit('}');
    this.skip();
    return new Node('MultiStmtBlock', this.loc(start), { body });
  }

  parseSingleStmtBlock() {
    this.skip();
    const start = this.pos;
    this.lit(':');
    this.skip();
    const stmt = this.parseBlockStmt();
    return new Node('SingleStmtBlock', this.loc(start), { stmt });
  }

  parseIfStmt() {
    this.skip();
    const start = this.pos;
    this.keyword('if');
    this.skip();
    const condition = this.parseExpression();
    this.skip();
    const consequent = this.parseBlock();
    const elifs = this.many(() => {
      this.skip();
      this.keyword('elif');
      this.skip();
      const c = this.parseExpression();
      this.skip();
      const b = this.parseBlock();
      return { condition: c, block: b };
    });
    const alternate = this.optional(() => {
      this.skip();
      this.keyword('else');
      this.skip();
      return this.parseBlock();
    });
    this.skip();
    return new Node('IfStmt', this.loc(start), {
      condition,
      consequent,
      elifs,
      alternate,
    });
  }

  parseWhileStmt() {
    this.skip();
    const start = this.pos;
    this.keyword('while');
    this.skip();
    const condition = this.parseExpression();
    this.skip();
    const body = this.parseBlock();
    this.skip();
    return new Node('WhileStmt', this.loc(start), { condition, body });
  }

  parseForStmt() {
    this.skip();
    const start = this.pos;
    this.keyword('for');
    this.skip();
    const name = this.iden();
    this.skip();
    this.keyword('in');
    this.skip();
    const items = this.parseExpressionList();
    this.skip();
    const body = this.parseBlock();
    this.skip();
    return new Node('ForStmt', this.loc(start), { name, items, body });
  }

  parseBreakStmt() {
    this.skip();
    const start = this.pos;
    this.keyword('break');
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('BreakStmt', this.loc(start));
  }

  parseContinueStmt() {
    this.skip();
    const start = this.pos;
    this.keyword('continue');
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('ContinueStmt', this.loc(start));
  }

  parsePanicStmt() {
    this.skip();
    const start = this.pos;
    this.keyword('panic');
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('PanicStmt', this.loc(start));
  }

  parseReturnStmt() {
    this.skip();
    const start = this.pos;
    this.keyword('return');
    this.skip();
    const value = this.optional(() => this.parseExpression());
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('ReturnStmt', this.loc(start), { value });
  }

  parseEmptyStmt() {
    this.skip();
    const start = this.pos;
    this.lit(';');
    this.skip();
    return new Node('EmptyStmt', this.loc(start));
  }

  parseExprStmt() {
    this.skip();
    const start = this.pos;
    const expression = this.parseExpression();
    this.skip();
    this.lit(';');
    this.skip();
    return new Node('ExprStmt', this.loc(start), { expression });
  }

  // expression = _ target:left_value op:assign value:expression _ / right_value
  parseExpression() {
    this.skip();
    const start = this.pos;
    const assign = this.optional(() => {
      const target = this.parseLeftValue();
      this.skip();
      const op = this.parseAssignOp();
      this.skip();
      const value = this.parseExpression();
      this.skip();
      return new Node('Assign', this.loc(start), { target, op, value });
    });
    if (assign !== null) return assign;
    return this.parseRightValue();
  }

  parseAssignOp() {
    const ops = [
      '||=', '&&=', '|=', '^=', '&=', '<<=', '>>=',
      '+=', '-=', '**=', '*=', '/=', '%=', '=',
    ];
    for (const op of ops) {
      if (this.peek(op)) {
        this.pos += op.length;
        this.skip();
        return op;
      }
    }
    this.fail();
  }

  parseLeftValue() {
    this.skip();
    const base = this.choice(
      () => this.parseIdentifier(),
      () => this.parseSelf(),
      () => this.parseGlobalAccess(),
      () => this.parseMemberAccess(),
    );
    const chain = this.many(() => this.parseLeftPostfix());
    this.skip();
    return this.applyPostfixChain(base, chain);
  }

  parseLeftPostfix() {
    return this.choice(
      () => this.parseMemberAccess(),
      () => this.parseIndexAccess(),
      () => this.parseExceptionCheck(),
    );
  }

  parseIdentifier() {
    this.skip();
    const start = this.pos;
    const name = this.iden();
    return new Node('Identifier', this.loc(start), { name });
  }

  parseSelf() {
    this.skip();
    const start = this.pos;
    this.keyword('self');
    return new Node('Self', this.loc(start));
  }

  parseGlobalAccess() {
    this.skip();
    const start = this.pos;
    this.keyword('global');
    this.skip();
    this.lit('.');
    this.skip();
    const name = this.iden();
    this.skip();
    const loc = this.loc(start);
    return new Node('MemberAccess', loc, {
      object: new Node('GlobalRoot', loc),
      name,
    });
  }

  applyPostfixChain(base, chain) {
    let node = base;
    for (const postfix of chain) {
      if (postfix.kind === 'MemberAccess') {
        node = new Node(
          'MemberAccess',
          postfix.loc,
          { object: node, name: postfix.name }
        );
      } else if (postfix.kind === 'IndexAccess') {
        node = new Node(
          'IndexAccess',
          postfix.loc,
          { object: node, index: postfix.index }
        );
      } else if (postfix.kind === 'ExceptionCheck') {
        node = new Node('ExceptionCheck', postfix.loc, { target: node });
      } else if (postfix.kind === 'Call') {
        node = new Node(
          'Call',
          postfix.loc,
          { callee: node, args: postfix.args }
        );
      } else if (postfix.kind === 'New') {
        node = new Node(
          'New',
          postfix.loc,
          { object: node, args: postfix.args }
        );
      } else {
        throw new Error(`unexpected postfix ${postfix.kind}`);
      }
    }
    return node;
  }

  parseRightValue() {
    this.skip();
    return this.choice(
      () => this.parseBinary(),
      () => this.parseExprBodiedAnonFunc()
    );
  }

  parseExprBodiedAnonFunc() {
    this.skip();
    const start = this.pos;
    this.keyword('func');
    this.skip();
    const body = this.parseFuncExprBody();
    this.skip();
    return new Node('AnonFunc', this.loc(start), { body });
  }

  parseMemberAccess() {
    this.skip();
    const start = this.pos;
    this.lit('.');
    this.skip();
    const name = this.iden();
    this.skip();
    return new Node('MemberAccess', this.loc(start), { object: null, name });
  }

  parseIndexAccess() {
    this.skip();
    const start = this.pos;
    this.lit('[');
    this.skip();
    const index = this.parseExpression();
    this.skip();
    this.lit(']');
    this.skip();
    return new Node('IndexAccess', this.loc(start), { object: null, index });
  }

  parseCall() {
    this.skip();
    const start = this.pos;
    this.lit('(');
    this.skip();
    const args = this.optional(() => this.parseExpressionList());
    this.skip();
    this.lit(')');
    this.skip();
    return new Node('Call', this.loc(start), {
      callee: null,
      args: args === null ? [] : args,
    });
  }

  parseNew() {
    this.skip();
    const start = this.pos;
    this.lit('.');
    this.skip();
    this.keyword('new');
    this.skip();
    const callee = this.optional(() => this.parseCall());
    this.skip();
    return new Node('New', this.loc(start), {
      object: null,
      args: callee === null ? [] : callee.args,
    });
  }

  parseExceptionCheck() {
    this.skip();
    const start = this.pos;
    this.lit('?');
    this.skip();
    return new Node('ExceptionCheck', this.loc(start), { target: null });
  }

  parseBinary() {
    return this.parseLogOr();
  }

  parseLogOr() {
    return this.foldBinary(() => this.parseLogAnd(), ['||']);
  }

  parseLogAnd() {
    return this.foldBinary(() => this.parseBitOr(), ['&&']);
  }

  parseBitOr() {
    return this.foldBinary(() => this.parseBitXor(), ['|']);
  }

  parseBitXor() {
    return this.foldBinary(() => this.parseBitAnd(), ['^']);
  }

  parseBitAnd() {
    return this.foldBinary(() => this.parseEquality(), ['&']);
  }

  // 左结合二元层。匹配到运算符但右侧解析失败时按 PEG 语义回退并结束本层。
  // 二元节点的 loc 指向运算符本身，供运算类诊断定位。
  foldBinary(next, ops) {
    let node = next();
    for (;;) {
      const save = this.pos;
      try {
        this.skip();
        const opStart = this.pos;
        const op = this.matchOp(ops);
        if (op === null) {
          this.pos = save;
          break;
        }
        this.skip();
        const right = next();
        node = new Node('Binary', this.loc(opStart), { op, left: node, right });
      } catch (err) {
        if (!(err instanceof Backtrack)) throw err;
        this.pos = save;
        break;
      }
    }
    this.skip();
    return node;
  }

  matchOp(ops) {
    for (const op of ops) {
      if (this.peek(op)) {
        this.pos += op.length;
        return op;
      }
    }
    return null;
  }

  parseEquality() {
    return this.parseSingleBinary(() => this.parseRelational(), ['==', '!=']);
  }

  parseRelational() {
    return this.parseSingleBinary(
      () => this.parseShift(),
      ['<=', '>=', '<', '>']
    );
  }

  // 只允许一次的比较层；连续比较在语句层缺少 `;` 而报语法错误。
  parseSingleBinary(next, ops) {
    const left = next();
    const save = this.pos;
    try {
      this.skip();
      const opStart = this.pos;
      const op = this.matchOp(ops);
      if (op === null) {
        this.pos = save;
        this.skip();
        return left;
      }
      this.skip();
      const right = next();
      this.skip();
      return new Node('Binary', this.loc(opStart), { op, left, right });
    } catch (err) {
      if (!(err instanceof Backtrack)) throw err;
      this.pos = save;
      this.skip();
      return left;
    }
  }

  parseShift() {
    return this.foldBinary(() => this.parseAdditive(), ['<<', '>>']);
  }

  parseAdditive() {
    return this.foldBinary(() => this.parseMultiplicative(), ['+', '-']);
  }

  parseMultiplicative() {
    return this.foldBinary(() => this.parseUnary(), ['*', '/', '%']);
  }

  // exponent = _ primary postfix* ( "**" _ unary )? _
  parseExponent() {
    this.skip();
    const base = this.parsePrimary();
    const chain = this.many(() => this.parsePostfix());
    let node = this.applyPostfixChain(base, chain);
    const save = this.pos;
    this.skip();
    if (this.peek('**')) {
      const opStart = this.pos;
      this.pos += 2;
      this.skip();
      const right = this.parseUnary();
      node = new Node('Binary', this.loc(opStart), {
        op: '**',
        left: node,
        right,
      });
    } else {
      this.pos = save;
    }
    this.skip();
    return node;
  }

  parseUnary() {
    this.skip();
    const start = this.pos;
    const ch = this.text[this.pos];
    if (ch === '!' || ch === '~' || ch === '+' || ch === '-') {
      this.pos += 1;
      this.skip();
      const operand = this.parseUnary();
      return new Node('Unary', this.loc(start), { op: ch, operand });
    }
    return this.parseExponent();
  }

  parsePostfix() {
    return this.choice(
      () => this.parseMemberAccess(),
      () => this.parseIndexAccess(),
      () => this.parseNew(),
      () => this.parseCall(),
      () => this.parseExceptionCheck(),
    );
  }

  parsePrimary() {
    this.skip();
    const value = this.choice(
      () => this.parseIdentifier(),
      () => this.parseFloat(),
      () => this.parseInt(),
      () => this.parseString(),
      () => this.parseBool('true', true),
      () => this.parseBool('false', false),
      () => this.parseUnit(),
      () => this.parseSelf(),
      () => this.parseGlobalAccess(),
      () => this.parseMemberAccess(),
      () => this.parseArrayLiteral(),
      () => this.parseListLiteral(),
      () => this.parseBlockBodiedAnonFunc(),
      () => this.parseAnonClass(),
      () => this.parseNative(),
      () => this.parseGroup(),
    );
    this.skip();
    return value;
  }

  parseFloat() {
    this.skip();
    const start = this.pos;
    const raw = this.floatLiteral();
    return new Node('FloatLiteral', this.loc(start), {
      raw,
      value: Number(raw),
    });
  }

  parseInt() {
    this.skip();
    const start = this.pos;
    const raw = this.intLiteral();
    return new Node('IntLiteral', this.loc(start), {
      raw,
      value: parseIntLiteral(raw),
    });
  }

  parseString() {
    this.skip();
    const start = this.pos;
    const raw = this.stringLiteral();
    return new Node('StringLiteral', this.loc(start), {
      raw,
      value: Parser.decodeString(raw),
    });
  }

  parseBool(word, value) {
    this.skip();
    const start = this.pos;
    this.keyword(word);
    return new Node('BoolLiteral', this.loc(start), { value });
  }

  parseUnit() {
    this.skip();
    const start = this.pos;
    this.keyword('unit');
    return new Node('UnitLiteral', this.loc(start));
  }

  parseArrayLiteral() {
    this.skip();
    const start = this.pos;
    this.lit('[');
    this.skip();
    const size = this.parseExpression();
    this.skip();
    this.lit(']');
    this.skip();
    return new Node('ArrayLiteral', this.loc(start), { size });
  }

  parseListLiteral() {
    this.skip();
    const start = this.pos;
    this.lit('{');
    this.skip();
    const elements = this.optional(() => this.parseExpressionList());
    this.skip();
    this.lit('}');
    this.skip();
    return new Node('ListLiteral', this.loc(start), {
      elements: elements === null ? [] : elements,
    });
  }

  parseBlockBodiedAnonFunc() {
    this.skip();
    const start = this.pos;
    this.keyword('func');
    this.skip();
    const body = this.parseFuncBlockBody();
    this.skip();
    return new Node('AnonFunc', this.loc(start), { body });
  }

  parseAnonClass() {
    this.skip();
    const start = this.pos;
    this.keyword('class');
    this.skip();
    const body = this.parseClassBody();
    this.skip();
    return new Node('AnonClass', this.loc(start), { body });
  }

  parseNative() {
    this.skip();
    const start = this.pos;
    this.keyword('native');
    this.skip();
    this.lit('(');
    this.skip();
    const args = this.parseExpressionList();
    this.skip();
    this.lit(')');
    this.skip();
    return new Node('NativeCall', this.loc(start), { args });
  }

  parseExpressionList() {
    this.skip();
    const first = this.parseExpression();
    const rest = this.many(() => {
      this.skip();
      this.lit(',');
      this.skip();
      return this.parseExpression();
    });
    this.skip();
    return [first, ...rest];
  }

  parseIdentifierList() {
    this.skip();
    const first = this.iden();
    const rest = this.many(() => {
      this.skip();
      this.lit(',');
      this.skip();
      return this.iden();
    });
    this.skip();
    return [first, ...rest];
  }

  parseQualifiedIden() {
    this.skip();
    const start = this.pos;
    const isGlobal = this.optional(() => {
      this.keyword('global');
      this.skip();
      this.lit('.');
      this.skip();
      return true;
    }) === true;
    const first = this.iden();
    const rest = this.many(() => {
      this.skip();
      this.lit('.');
      this.skip();
      return this.iden();
    });
    this.skip();
    return new Node('QualifiedIden', this.loc(start), {
      names: [first, ...rest],
      isGlobal,
    });
  }

  parseGroup() {
    this.skip();
    const start = this.pos;
    this.lit('(');
    this.skip();
    const expression = this.parseExpression();
    this.skip();
    this.lit(')');
    this.skip();
    return new Node('Group', this.loc(start), { expression });
  }
}

// 整数文字转 64 位有符号整数；超出范围返回 null，由静态检查报错。
export function parseIntLiteral(raw) {
  const value = BigInt(raw);
  return value > 9223372036854775807n ? null : value;
}
