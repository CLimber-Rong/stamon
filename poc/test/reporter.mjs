// Reporter that prints one line per test module instead of every test case.
export default async function* reporter(source) {
  const modules = [];
  const failuresByFile = new Map();
  for await (const event of source) {
    const data = event.data ?? {};
    if (event.type === 'test:fail' && data.nesting > 0) {
      const failures = failuresByFile.get(data.file) ?? [];
      const cause = data.details?.error?.cause ?? data.details?.error;
      failures.push({
        name: data.name,
        message: cause?.message ?? String(cause),
      });
      failuresByFile.set(data.file, failures);
      continue;
    }
    if (event.type !== 'test:complete') continue;
    const details = data.details ?? {};
    if (details.type !== 'suite' || data.nesting !== 0) continue;
    const failures = failuresByFile.get(data.file) ?? [];
    failuresByFile.set(data.file, []);
    modules.push({
      name: data.name,
      duration: details.duration_ms ?? 0,
      passed: details.passed !== false && failures.length === 0,
      failures,
    });
  }
  let failed = 0;
  for (const module of modules) {
    const status = module.passed ? 'ok' : 'failed';
    if (!module.passed) failed += 1;
    const time = module.duration.toFixed(4);
    yield `testing ${module.name}...${status} (${time}ms)\n`;
    for (const failure of module.failures) {
      yield `  ${failure.name}: ${failure.message}\n`;
    }
  }
  yield `\n${modules.length - failed} modules passed, ${failed} failed\n`;
}
