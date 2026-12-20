import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SourceManager, StamonError } from '../src/diagnostics.mjs';
import { Loader } from '../src/loader.mjs';
import { analyzeProgram } from '../src/analyzer.mjs';
import { Runtime } from '../src/runtime.mjs';

const cliPath = path.join(import.meta.dirname, '..', 'src', 'cli.mjs');

function commentStart(line) {
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '/' && line[i + 1] === '/') {
      return i;
    }
  }
  return -1;
}

// 从测试源码中提取输出行与预期错误片段。
export function parseAnnotations(source) {
  const outputs = [];
  const errors = [];
  for (const line of source.split(/\r\n|\n|\r/)) {
    const start = commentStart(line);
    if (start < 0) continue;
    const comment = line.slice(start);
    if (!comment.startsWith('///')) continue;
    const payload = comment.slice(3);
    if (payload.startsWith('#error:')) {
      errors.push(payload.slice('#error:'.length).trim());
    } else {
      outputs.push(payload);
    }
  }
  return { outputs, errors };
}

// 在内存里运行源码并捕获诊断，返回输出、退出码与错误消息。
export function runProgram(file, source, options = {}) {
  const sourceManager = new SourceManager();
  const chunks = [];
  try {
    const loader = new Loader(sourceManager, options);
    const entry = loader.loadEntry(file, source);
    const programInfo = analyzeProgram(entry, loader);
    new Runtime(programInfo, {
      writeOut: (text) => chunks.push(text),
      nativeCalls: options.nativeCalls,
    }).run();
    return { stdout: chunks.join(''), stderr: '', exitCode: 0 };
  } catch (error) {
    if (!(error instanceof StamonError)) throw error;
    return {
      stdout: chunks.join(''),
      stderr: error.diagnostic.format(sourceManager),
      exitCode: error.exitCode,
      message: error.diagnostic.message,
    };
  }
}

// 读取测试夹具并在内存里运行。
export function runFile(file, options = {}) {
  return runProgram(file, fs.readFileSync(file, 'utf8'), options);
}

// 在内存里分析源码，返回 ProgramInfo 或抛出诊断错误。
export function analyzeProgramSource(file, source, options = {}) {
  const sourceManager = new SourceManager();
  const loader = new Loader(sourceManager, options);
  const entry = loader.loadEntry(file, source);
  return analyzeProgram(entry, loader);
}

// 以子进程方式调用命令行入口，返回退出码、标准输出与标准错误。
export function runCli(args, cwd) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

// 把输出行断言转换为程序应产生的完整标准输出。
export function expectedStdout(annotations) {
  return annotations.outputs.map((line) => line + '\n').join('');
}
