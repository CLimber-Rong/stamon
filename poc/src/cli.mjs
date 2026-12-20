import fs from 'node:fs';
import { SourceManager, StamonError } from './diagnostics.mjs';
import { Loader } from './loader.mjs';
import { analyzeProgram } from './analyzer.mjs';
import { Runtime } from './runtime.mjs';

const EXIT_USAGE = 2;
const USAGE = 'usage: node poc/src/cli.mjs run <file> ' +
  '[--include <dir>]...\n';

// 命令行入口：解析 run 子命令，串起加载、分析、运行，并统一输出诊断。
class Cli {
  constructor(args, io = { out: process.stdout, err: process.stderr }) {
    this.args = args;
    this.io = io;
    this.sourceManager = new SourceManager();
  }

  parseArguments() {
    if (this.args[0] !== 'run') return null;
    let file = null;
    const includeDirs = [];
    for (let i = 1; i < this.args.length; i += 1) {
      const arg = this.args[i];
      if (arg === '--include') {
        const directory = this.args[i + 1];
        if (directory === undefined) return null;
        includeDirs.push(directory);
        i += 1;
      } else if (arg.startsWith('-') || file !== null) {
        return null;
      } else {
        file = arg;
      }
    }
    if (file === null) return null;
    return { file, includeDirs };
  }

  run() {
    const parsed = this.parseArguments();
    if (parsed === null) {
      this.io.err.write(USAGE);
      return EXIT_USAGE;
    }
    const { file, includeDirs } = parsed;
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      this.io.err.write(`cannot read file '${file}'\n`);
      return EXIT_USAGE;
    }
    try {
      const loader = new Loader(this.sourceManager, {
        cwd: process.cwd(),
        includeDirs,
      });
      const entry = loader.loadEntry(file, text);
      const programInfo = analyzeProgram(entry, loader);
      new Runtime(programInfo, { writeOut: (s) => this.io.out.write(s) }).run();
      return 0;
    } catch (error) {
      if (!(error instanceof StamonError)) throw error;
      this.io.err.write(error.diagnostic.format(this.sourceManager) + '\n');
      return error.exitCode;
    }
  }
}

const cli = new Cli(process.argv.slice(2));
process.exitCode = cli.run();
