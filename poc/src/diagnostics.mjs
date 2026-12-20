// 源码位置、源码管理、诊断与错误类型。

export class SourceLocation {
  constructor(file, line, col, offset = 0) {
    this.file = file;
    this.line = line;
    this.col = col;
    this.offset = offset;
  }

  toString() {
    return `${this.file}:${this.line}:${this.col}`;
  }
}

export class SourceManager {
  constructor() {
    this.sources = new Map();
  }

  add(file, text) {
    this.sources.set(file, text);
  }

  lineText(file, line) {
    const text = this.sources.get(file);
    if (text === undefined) return '';
    return text.split(/\r\n|\n|\r/)[line - 1] ?? '';
  }
}

export class Diagnostic {
  constructor(kind, message, loc) {
    this.kind = kind;
    this.message = message;
    this.loc = loc;
  }

  static error(message, loc) {
    return new Diagnostic('error', message, loc);
  }

  static panic(message, loc) {
    return new Diagnostic('panic', message, loc);
  }

  format(sourceManager) {
    const { file, line, col } = this.loc;
    const lineNo = String(line);
    const gutter = ' '.repeat(lineNo.length);
    const sourceLine = sourceManager ? sourceManager.lineText(file, line) : '';
    const caret = ' '.repeat(Math.max(0, col - 1));
    return (
      `${file}:${line}:${col}: ${this.kind}: ${this.message}\n` +
      `${lineNo} | ${sourceLine}\n` +
      `${gutter} | ${caret}^`
    );
  }
}

export class StamonError extends Error {
  constructor(diagnostic, exitCode) {
    super(diagnostic.message);
    this.name = new.target.name;
    this.diagnostic = diagnostic;
    this.exitCode = exitCode;
  }
}

export class ParseError extends StamonError {
  constructor(diagnostic) {
    super(diagnostic, 2);
  }
}

export class StaticError extends StamonError {
  constructor(diagnostic) {
    super(diagnostic, 2);
  }
}

export class RuntimeError extends StamonError {
  constructor(diagnostic) {
    super(diagnostic, 1);
  }
}

export class PanicError extends StamonError {
  constructor(diagnostic) {
    super(diagnostic, 1);
  }
}

export class TopLevelError extends StamonError {
  constructor(diagnostic) {
    super(diagnostic, 1);
  }
}
