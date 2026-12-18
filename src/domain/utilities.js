import crypto from 'node:crypto';

/**
 * Utilitários dos comandos de chat (sem dependências externas e sem rede).
 */

const TIME_ZONE = 'America/Sao_Paulo';

export function nowText(now = new Date()) {
  const formatted = new Intl.DateTimeFormat('pt-BR', {
    timeZone: TIME_ZONE,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(now);
  return `🕒 ${formatted} (${TIME_ZONE})`;
}

// ---------- calculadora ----------

class CalcError extends Error {}

function tokenize(expression) {
  const tokens = [];
  let index = 0;
  const source = String(expression);
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^\d+(?:\.\d+)?/.exec(source.slice(index));
      if (!match) throw new CalcError(`número inválido perto de "${source.slice(index, index + 8)}"`);
      tokens.push({ type: 'number', value: Number(match[0]) });
      index += match[0].length;
      continue;
    }
    if ('+-*/%^()'.includes(char)) {
      tokens.push({ type: char });
      index += 1;
      continue;
    }
    throw new CalcError(`caractere não suportado: "${char}"`);
  }
  return tokens;
}

function evaluate(tokens) {
  let position = 0;
  const peek = () => tokens[position];
  const consume = (type) => {
    if (peek()?.type !== type) throw new CalcError('expressão incompleta');
    return tokens[position++];
  };

  function primary() {
    const token = peek();
    if (!token) throw new CalcError('expressão incompleta');
    if (token.type === 'number') {
      position += 1;
      return token.value;
    }
    if (token.type === '(') {
      position += 1;
      const value = expression();
      consume(')');
      return value;
    }
    if (token.type === '-') {
      position += 1;
      return -primary();
    }
    if (token.type === '+') {
      position += 1;
      return primary();
    }
    throw new CalcError(`esperado número ou "(" e veio "${token.type}"`);
  }

  function factor() {
    let value = primary();
    while (peek()?.type === '^') {
      position += 1;
      value **= factor();
    }
    return value;
  }

  function term() {
    let value = factor();
    while (peek() && ['*', '/', '%'].includes(peek().type)) {
      const op = tokens[position++].type;
      const right = factor();
      if ((op === '/' || op === '%') && right === 0) throw new CalcError('divisão por zero');
      if (op === '*') value *= right;
      else if (op === '/') value /= right;
      else value %= right;
    }
    return value;
  }

  function expression() {
    let value = term();
    while (peek() && ['+', '-'].includes(peek().type)) {
      const op = tokens[position++].type;
      const right = term();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  }

  const result = expression();
  if (position !== tokens.length) throw new CalcError('sobrou parte da expressão');
  if (!Number.isFinite(result)) throw new CalcError('resultado inválido');
  return result;
}

const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 10 });

/** Calcula uma expressão aritmética (+, -, *, /, %, ^ e parênteses), sem eval. */
export function calculate(expression) {
  const source = String(expression ?? '').trim();
  if (!source) throw new CalcError('informe a expressão, ex.: /calc (12 + 3) * 4');
  if (source.length > 200) throw new CalcError('expressão muito longa (máx. 200 caracteres)');
  const value = evaluate(tokenize(source));
  return `🧮 ${source} = ${numberFormat.format(value)}`;
}

// ---------- dado ----------

/** Rola dados no formato NdM (ex.: 2d6), dN ou N. Padrão: 1d6. */
export function rollDice(spec) {
  const source = String(spec ?? '').trim().toLowerCase() || '1d6';
  let count = 1;
  let sides;
  const match = /^(\d{1,2})?d(\d{1,4})$/.exec(source);
  if (match) {
    count = Math.min(Math.max(Number.parseInt(match[1] ?? '1', 10), 1), 20);
    sides = Number.parseInt(match[2], 10);
  } else if (/^\d{1,4}$/.test(source)) {
    sides = Number.parseInt(source, 10);
  } else {
    throw new CalcError('formato inválido: use /dado, /dado 20 ou /dado 2d6');
  }
  if (sides < 2 || sides > 1000) throw new CalcError('o dado precisa ter entre 2 e 1000 lados');
  const rolls = Array.from({ length: count }, () => crypto.randomInt(1, sides + 1));
  const total = rolls.reduce((sum, value) => sum + value, 0);
  const detail = count > 1 ? ` (${rolls.join(' + ')})` : '';
  return `🎲 ${source}: ${total}${detail}`;
}

// ---------- escolher / sortear ----------

/** Escolhe uma opção aleatória: separadas por "|", vírgula ou espaço. */
export function pickChoice(args) {
  const source = String(args ?? '').trim();
  if (!source) throw new CalcError('informe as opções, ex.: /escolher pizza | sushi | hambúrguer');
  const options = (/[|,]/.test(source) ? source.split(/\s*[|,]\s*/) : source.split(/\s+/))
    .map((option) => option.trim())
    .filter(Boolean);
  if (options.length < 2) throw new CalcError('informe pelo menos 2 opções');
  if (options.length > 50) throw new CalcError('no máximo 50 opções');
  return `🎯 entre ${options.length} opções: *${options[crypto.randomInt(0, options.length)]}*`;
}

// ---------- geradores ----------

export function uuid() {
  return `🆔 ${crypto.randomUUID()}`;
}

const PASSWORD_CHARS = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*+-?';

export function makePassword(size) {
  const parsed = Number.parseInt(size, 10);
  const length = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 8), 64) : 16;
  let password = '';
  for (let i = 0; i < length; i += 1) password += PASSWORD_CHARS[crypto.randomInt(0, PASSWORD_CHARS.length)];
  return `🔑 ${password}`;
}

// ---------- texto ----------

export function base64Command(args) {
  const source = String(args ?? '').trim();
  const match = /^(encode|decodificar|decode|descodificar)\s+([\s\S]+)$/i.exec(source);
  const mode = match ? match[1].toLowerCase() : 'encode';
  const text = match ? match[2] : source;
  if (!text) throw new CalcError('informe o texto, ex.: /base64 encode olá');
  if (text.length > 2000) throw new CalcError('texto muito longo (máx. 2000 caracteres)');
  if (mode.startsWith('enc')) {
    return `🔤 ${Buffer.from(text, 'utf8').toString('base64')}`;
  }
  const decoded = Buffer.from(text, 'base64').toString('utf8');
  if (!decoded) throw new CalcError('não consegui decodificar esse base64');
  return `🔤 ${decoded}`;
}

export function hashCommand(text) {
  const source = String(text ?? '').trim();
  if (!source) throw new CalcError('informe o texto, ex.: /hash minha frase');
  const digest = crypto.createHash('sha256').update(source).digest('hex');
  return `#️⃣ sha256: ${digest}`;
}

export function countText(text) {
  const source = String(text ?? '');
  if (!source.trim()) throw new CalcError('informe o texto, ex.: /contar uma frase qualquer');
  const chars = source.length;
  const noSpaces = source.replace(/\s/g, '').length;
  const words = source.trim().split(/\s+/).length;
  const lines = source.split(/\r?\n/).length;
  return `📏 ${chars} caracteres · ${noSpaces} sem espaços · ${words} palavras · ${lines} linha(s)`;
}

export function reverseText(text) {
  const source = String(text ?? '');
  if (!source.trim()) throw new CalcError('informe o texto, ex.: /inverter abc');
  return `🔁 ${Array.from(source).reverse().join('')}`;
}

export { CalcError };
