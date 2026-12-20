import fs from 'node:fs';
import path from 'node:path';
import { Parser } from './parser.mjs';
import { Diagnostic, StaticError } from './diagnostics.mjs';

// 已加载源文件记录：key 为诊断与模块表使用的文件标识。
export class FileRecord {
  constructor(key, text, ast) {
    this.key = key;
    this.text = text;
    this.ast = ast;
  }
}

// 源文件加载器：入口文件保持传入 key，导入文件按绝对路径去重。
export class Loader {
  constructor(sourceManager, options = {}) {
    this.sourceManager = sourceManager;
    this.files = new Map();
    this.cwd = path.resolve(options.cwd ?? process.cwd());
    this.includeDirs = (options.includeDirs ?? []).map((directory) => (
      path.resolve(this.cwd, directory)
    ));
    this.searchDirs = [this.cwd, ...this.includeDirs];
  }

  loadEntry(file, text) {
    this.sourceManager.add(file, text);
    const ast = new Parser(file, text).parseProgram();
    const record = new FileRecord(file, text, ast);
    this.files.set(file, record);
    return record;
  }

  loadImport(spec, loc) {
    for (const directory of this.searchDirs) {
      const key = path.resolve(directory, spec);
      const cached = this.files.get(key);
      if (cached) return cached;
      let text;
      try {
        text = fs.readFileSync(key, 'utf8');
      } catch {
        continue;
      }
      this.sourceManager.add(key, text);
      const ast = new Parser(key, text).parseProgram();
      const record = new FileRecord(key, text, ast);
      this.files.set(key, record);
      return record;
    }
    throw new StaticError(
      Diagnostic.error(`cannot find imported file '${spec}'`, loc),
    );
  }

  get(key) {
    return this.files.get(key);
  }
}
