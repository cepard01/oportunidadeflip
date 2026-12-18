/**
 * Comandos do bot com prefixo "/".
 *
 * Públicos (grupo e privado do dono):
 *   /ajuda, /help, /comandos, /start
 *   /buscar <texto>  (aliases: /pedido, /pesquisar)
 *   /ping
 *   /hora
 *   /calc <expressão>
 *   /dado [NdM]
 *   /escolher <a> | <b> | <c>
 *   /senha [tamanho]
 *   /uuid
 *   /base64 [encode|decode] <texto>
 *   /hash <texto>
 *   /contar <texto>
 *   /inverter <texto>
 *
 * Só no privado do dono:
 *   /status
 *   /pedidos [status]
 *   /eventos [n]
 *   /id
 */

export const COMMAND_PREFIX = '/';

const ALIASES = new Map([
  ['ajuda', 'ajuda'],
  ['help', 'ajuda'],
  ['comandos', 'ajuda'],
  ['start', 'ajuda'],
  ['buscar', 'buscar'],
  ['pedido', 'buscar'],
  ['pesquisar', 'buscar'],
  ['ping', 'ping'],
  ['hora', 'hora'],
  ['horario', 'hora'],
  ['horário', 'hora'],
  ['calc', 'calc'],
  ['calcular', 'calc'],
  ['conta', 'calc'],
  ['dado', 'dado'],
  ['dados', 'dado'],
  ['d', 'dado'],
  ['escolher', 'escolher'],
  ['sorteio', 'escolher'],
  ['sortear', 'escolher'],
  ['senha', 'senha'],
  ['password', 'senha'],
  ['uuid', 'uuid'],
  ['base64', 'base64'],
  ['hash', 'hash'],
  ['contar', 'contar'],
  ['inverter', 'inverter'],
  ['status', 'status'],
  ['pedidos', 'pedidos'],
  ['fila', 'pedidos'],
  ['eventos', 'eventos'],
  ['id', 'id'],
]);

const OWNER_COMMANDS = ['status', 'pedidos', 'eventos', 'id'];

/**
 * Reconhece "/comando argumentos" no início da mensagem.
 * Retorna { name, command, args } ou null.
 */
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  const match = /^\s*\/([\p{L}\p{N}_-]+)(?:\s+([\s\S]*))?$/u.exec(text);
  if (!match) return null;
  const name = match[1].toLowerCase();
  const command = ALIASES.get(name) ?? null;
  return { name, command, args: (match[2] ?? '').trim() };
}

export function isOwnerCommand(command) {
  return OWNER_COMMANDS.includes(command);
}

export function helpText({ privateChat = false } = {}) {
  const lines = [
    '🤖 *Comandos*',
    '',
    '*Ofertas*',
    '/buscar <o que você quer> — pede uma busca personalizada',
    '',
    '*Utilidades*',
    '/hora — data e hora atuais',
    '/calc <expressão> — calculadora (ex.: /calc (12 + 3) * 4)',
    '/dado [NdM] — rola dados (ex.: /dado 2d6)',
    '/escolher a | b | c — escolhe uma opção',
    '/senha [tamanho] — gera uma senha forte',
    '/uuid — gera um identificador único',
    '/base64 [encode|decode] <texto>',
    '/hash <texto> — SHA-256 do texto',
    '/contar <texto> — conta caracteres e palavras',
    '/inverter <texto>',
    '/ping — teste rápido',
  ];
  if (privateChat) {
    lines.push(
      '',
      '*Administração (só no privado do dono)*',
      '/status — estado do sistema e do canal',
      '/pedidos [novo|processando|respondido|erro] — últimos pedidos',
      '/eventos [n] — últimos eventos',
      '/id — identificadores deste chat',
    );
  } else {
    lines.push('', 'No grupo, também dá para mencionar o bot: @zip <pedido>');
  }
  return lines.join('\n');
}

export function statusLabel(counts = {}) {
  const keys = ['novo', 'processando', 'respondido', 'erro'];
  return keys.map((key) => `${key}: ${counts[key] ?? 0}`).join(' · ');
}
