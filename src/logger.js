/**
 * Logger estruturado minimalista (JSON por linha).
 * Nunca logue tokens/sessões: os módulos devem registrar apenas metadados.
 */

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

function serializeError(err) {
  if (!err) return undefined;
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      ...(err.status !== undefined ? { status: err.status } : {}),
      ...(err.code !== undefined ? { code: err.code } : {}),
    };
  }
  return String(err);
}

export function createLogger({ level = 'info', base = {}, stdout = process.stdout, stderr = process.stderr } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function emit(levelName, msg, fields = {}) {
    if (LEVELS[levelName] < threshold) return;
    const entry = {
      ts: new Date().toISOString(),
      level: levelName,
      msg,
      ...base,
    };
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      entry[key] = key === 'error' || key === 'err' ? serializeError(value) : value;
    }
    const line = `${JSON.stringify(entry)}\n`;
    if (LEVELS[levelName] >= LEVELS.warn) stderr.write(line);
    else stdout.write(line);
  }

  return {
    level,
    // Verbosidade extra exigida por libs (ex.: Baileys chama logger.trace).
    trace: (msg, fields) => emit('debug', msg, fields),
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    fatal: (msg, fields) => emit('error', msg, fields),
    child: (bindings) => createLogger({ level, base: { ...base, ...bindings }, stdout, stderr }),
  };
}

export function createSilentLogger() {
  return createLogger({ level: 'silent' });
}
