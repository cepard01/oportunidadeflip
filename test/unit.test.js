import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { parseMentionRequest } from '../src/domain/mentions.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { createBaileysGateway } from '../src/baileys/waGateway.js';
import { parseCommand, isOwnerCommand, helpText } from '../src/domain/commands.js';
import {
  CalcError,
  base64Command,
  calculate,
  countText,
  hashCommand,
  makePassword,
  pickChoice,
  reverseText,
  rollDice,
  uuid,
} from '../src/domain/utilities.js';
import {
  extractMentionedJids,
  extractMessageText,
  extractProtocolTargetId,
  isEditMessage,
  isIgnorableMessage,
  toIncomingMessage,
} from '../src/baileys/extract.js';

describe('parseMentionRequest (texto)', () => {
  test('extrai o pedido após @zip', () => {
    const r = parseMentionRequest('@zip busque placas de video rtx 2060 em todo rio de janeiro');
    assert.equal(r.pedido, 'busque placas de video rtx 2060 em todo rio de janeiro');
    assert.equal(r.mencionado, '@zip');
    assert.equal(r.origem, 'texto');
  });

  test('case-insensitive e menção no meio do texto', () => {
    const r = parseMentionRequest('oi @ZIP, busca isso');
    assert.deepEqual(r, { pedido: 'oi, busca isso', mencionado: '@ZIP', origem: 'texto' });
  });

  test('menção no início com vírgula depois', () => {
    const r = parseMentionRequest('@ZIP, busca isso');
    assert.equal(r.pedido, 'busca isso');
    assert.equal(r.mencionado, '@ZIP');
  });

  test('menção com pontuação antes do pedido', () => {
    assert.equal(parseMentionRequest('@zip: acha monitor').pedido, 'acha monitor');
  });

  test('menção sozinha resulta em pedido vazio', () => {
    assert.deepEqual(parseMentionRequest('@zip'), { pedido: '', mencionado: '@zip', origem: 'texto' });
  });

  test('não confunde prefixo de outra palavra', () => {
    assert.equal(parseMentionRequest('@zipper acha'), null);
    assert.equal(parseMentionRequest('programador @zipado'), null);
  });

  test('sem menção retorna null', () => {
    assert.equal(parseMentionRequest('mensagem qualquer'), null);
    assert.equal(parseMentionRequest(''), null);
    assert.equal(parseMentionRequest(undefined), null);
  });

  test('respeita menção customizada', () => {
    assert.equal(parseMentionRequest('@muse faz isso', '@muse').pedido, 'faz isso');
  });

  test('mantém outras menções no texto do pedido', () => {
    const r = parseMentionRequest('@zip acha isso @joao');
    assert.equal(r.pedido, 'acha isso @joao');
  });
});

describe('parseMentionRequest (JID do bot)', () => {
  const selfJids = ['5521979880921:12@s.whatsapp.net', '999888777@lid'];

  test('detecta @<número> do bot no texto', () => {
    const r = parseMentionRequest({ text: '@5521979880921 busque rtx 2060', mention: null, selfJids });
    assert.equal(r.pedido, 'busque rtx 2060');
    assert.equal(r.mencionado, '@5521979880921');
  });

  test('detecta menção via mentionedJid com texto usando outro formato', () => {
    // WhatsApp pode escrever "@Zip" (nome) enquanto mentionedJid aponta para o JID do bot
    const r = parseMentionRequest({
      text: '@zip busque 2060',
      mention: null,
      selfJids,
      selfNames: ['Zip'],
      mentionedJid: ['5521979880921@s.whatsapp.net'],
    });
    assert.equal(r.pedido, 'busque 2060');
    assert.equal(r.origem, 'mentionedJid');
  });

  test('menção numérica ao jid com @ no texto e mentionedJid vazio', () => {
    const r = parseMentionRequest({ text: '@5521979880921 busca x', mention: null, selfJids });
    assert.equal(r.pedido, 'busca x');
    assert.equal(r.origem, 'texto-jid');
  });

  test('mentionedJid de outra pessoa não dispara', () => {
    const r = parseMentionRequest({
      text: '@joao busca x',
      mention: null,
      selfJids,
      mentionedJid: ['141407738134630@lid'],
    });
    assert.equal(r, null);
  });

  test('menção ao bot mesmo sem texto @ reconhecível (só mentionedJid)', () => {
    const r = parseMentionRequest({ text: 'busca x', mention: null, selfJids, mentionedJid: ['999888777@lid'] });
    assert.ok(r);
    assert.equal(r.pedido, 'busca x');
  });
});

describe('loadConfig', () => {
  test('valores padrão compatíveis com o blueprint', () => {
    const cfg = loadConfig({});
    assert.equal(cfg.whatsapp.groupJid, '120363415959856970@g.us');
    assert.equal(cfg.whatsapp.mention, '@zip');
    assert.equal(cfg.whatsapp.ackText, 'buscando');
    assert.equal(cfg.isProduction, false);
    assert.equal(cfg.authDbPath, './data/baileys-auth.db');
  });

  test('rejeita booleano inválido', () => {
    assert.throws(() => loadConfig({ WHATSAPP_ENABLED: 'talvez' }), ConfigError);
  });

  test('rejeita JID de grupo inválido', () => {
    assert.throws(() => loadConfig({ WHATSAPP_GROUP_JID: '12345' }), ConfigError);
  });

  test('porta e log level inválidos', () => {
    assert.throws(() => loadConfig({ PORT: '99999' }), ConfigError);
    assert.throws(() => loadConfig({ LOG_LEVEL: 'verbose' }), ConfigError);
  });
});

describe('baileys/extract', () => {
  test('extrai texto de conversation e extendedTextMessage', () => {
    assert.equal(extractMessageText({ conversation: 'oi' }), 'oi');
    assert.equal(extractMessageText({ extendedTextMessage: { text: '@zip busca x' } }), '@zip busca x');
  });

  test('extrai caption de imagem', () => {
    assert.equal(extractMessageText({ imageMessage: { caption: 'legenda' } }), 'legenda');
  });

  test('desembrulha ephemeral e viewOnce', () => {
    assert.equal(extractMessageText({ ephemeralMessage: { message: { conversation: 'efemera' } } }), 'efemera');
    assert.equal(extractMessageText({ viewOnceMessage: { message: { conversation: 'vista' } } }), 'vista');
  });

  test('extrai mentionedJid do contexto', () => {
    const jids = extractMentionedJids({
      extendedTextMessage: { text: '@5521 busca', contextInfo: { mentionedJid: ['5521979880921@s.whatsapp.net'] } },
    });
    assert.deepEqual(jids, ['5521979880921@s.whatsapp.net']);
  });

  test('detecta edição e mensagem ignorável', () => {
    // isEditMessage espera um WAMessage ({ message: proto.IMessage })
    assert.equal(isEditMessage({ message: { protocolMessage: { type: 14 } } }), true);
    assert.equal(isEditMessage({ message: { conversation: 'oi' } }), false);
    // isIgnorableMessage espera o proto.IMessage diretamente
    assert.equal(isIgnorableMessage({ protocolMessage: { type: 0 } }), true);
    assert.equal(isIgnorableMessage({ conversation: 'oi' }), false);
    assert.equal(isIgnorableMessage(undefined), true);
  });

  test('mensagem ephemeral mantém o id do WAMessage', () => {
    const raw = {
      key: { id: 'TOP' },
      message: { ephemeralMessage: { message: { conversation: 'oi' } } },
    };
    assert.equal(toIncomingMessage(raw).id, 'TOP');
  });

  test('toIncomingMessage marca editOf com o id alvo do protocolMessage', () => {
    const raw = {
      key: { remoteJid: '120363415959856970@g.us', id: 'EDIT1' },
      message: { protocolMessage: { type: 14, key: { id: 'ORIG1' } } },
    };
    const m = toIncomingMessage(raw);
    assert.equal(m.editOf, 'ORIG1');
    assert.equal(extractProtocolTargetId(raw), 'ORIG1');
  });

  test('toIncomingMessage converte WAMessage', () => {
    const m = toIncomingMessage({
      key: { remoteJid: '120363415959856970@g.us', participant: '141407738134630@lid', id: 'ABC', fromMe: false },
      pushName: 'pedro',
      messageTimestamp: 1766000000,
      message: { extendedTextMessage: { text: '@zip busca', contextInfo: { mentionedJid: ['5521979880921@s.whatsapp.net'] } } },
    });
    assert.equal(m.id, 'ABC');
    assert.equal(m.fromMe, false);
    assert.equal(m.chatJid, '120363415959856970@g.us');
    assert.equal(m.author, 'pedro');
    assert.equal(m.authorId, '141407738134630@lid');
    assert.equal(m.text, '@zip busca');
    assert.deepEqual(m.mentionedJid, ['5521979880921@s.whatsapp.net']);
    assert.equal(m.timestamp, new Date(1766000000 * 1000).toISOString());
    assert.equal(m.editOf, undefined);
  });
});

describe('comandos do bot', () => {
  test('reconhece comandos e aliases', () => {
    const cmd = parseCommand('/buscar placa rtx 3060');
    assert.equal(cmd.command, 'buscar');
    assert.equal(cmd.args, 'placa rtx 3060');
    assert.equal(parseCommand('/pedido monitor').command, 'buscar');
    assert.equal(parseCommand('/HELP').command, 'ajuda');
    assert.equal(parseCommand('/start').command, 'ajuda');
  });

  test('ignora texto que não é comando', () => {
    assert.equal(parseCommand('buscar placa'), null);
    assert.equal(parseCommand('oi /buscar'), null);
    assert.equal(parseCommand(''), null);
  });

  test('classifica comandos de dono', () => {
    assert.equal(isOwnerCommand('status'), true);
    assert.equal(isOwnerCommand('pedidos'), true);
    assert.equal(isOwnerCommand('buscar'), false);
    assert.equal(isOwnerCommand('ajuda'), false);
  });

  test('ajuda mostra comandos públicos e de dono conforme o chat', () => {
    assert.match(helpText(), /\/buscar/);
    assert.doesNotMatch(helpText(), /\/status/);
    assert.match(helpText({ privateChat: true }), /\/status/);
  });
});

describe('comandos de utilidade', () => {
  test('/calc resolve precedência e parênteses', () => {
    assert.equal(calculate('2 + 3 * 4'), '🧮 2 + 3 * 4 = 14');
    assert.equal(calculate('(2 + 3) * 4'), '🧮 (2 + 3) * 4 = 20');
    assert.equal(calculate('2^10'), '🧮 2^10 = 1.024');
    assert.equal(calculate('-5 + 10 % 4'), '🧮 -5 + 10 % 4 = -3');
  });

  test('/calc rejeita entrada inválida sem eval', () => {
    assert.throws(() => calculate(''), CalcError);
    assert.throws(() => calculate('1 / 0'), /zero/);
    assert.throws(() => calculate('process.exit()'), CalcError);
    assert.throws(() => calculate('2 +'), CalcError);
  });

  test('/dado sorteia dentro do intervalo', () => {
    for (let i = 0; i < 30; i += 1) {
      const match = /🎲 2d6: (\d+) \((\d+) \+ (\d+)\)/.exec(rollDice('2d6'));
      assert.ok(match);
      const [total, a, b] = match.slice(1).map(Number);
      assert.equal(total, a + b);
      assert.ok(a >= 1 && a <= 6 && b >= 1 && b <= 6);
    }
    assert.match(rollDice(''), /🎲 1d6: \d/);
    assert.throws(() => rollDice('abc'), CalcError);
  });

  test('/escolher escolhe uma das opções', () => {
    for (let i = 0; i < 20; i += 1) {
      const result = pickChoice('pizza | sushi | hambúrguer');
      assert.ok(['pizza', 'sushi', 'hambúrguer'].some((o) => result.includes(o)));
    }
    assert.throws(() => pickChoice('pizza'), CalcError);
    assert.throws(() => pickChoice(''), CalcError);
  });

  test('/senha gera senha no tamanho pedido', () => {
    const result = makePassword('20');
    assert.equal([...result.replace('🔑 ', '')].length, 20);
    assert.equal([...makePassword('999').replace('🔑 ', '')].length, 64);
    assert.equal([...makePassword('1').replace('🔑 ', '')].length, 8);
  });

  test('/base64 codifica e decodifica', () => {
    assert.equal(base64Command('encode olá'), '🔤 b2zDoQ==');
    assert.equal(base64Command('decode b2zDoQ=='), '🔤 olá');
    assert.equal(base64Command('olá'), '🔤 b2zDoQ==');
  });

  test('/hash, /contar e /inverter', () => {
    assert.match(hashCommand('abc'), /^#️⃣ sha256: [0-9a-f]{64}$/);
    assert.match(countText('duas palavras'), /13 caracteres/);
    assert.match(countText('duas palavras'), /2 palavras/);
    assert.equal(reverseText('abc'), '🔁 cba');
  });

  test('/uuid gera um UUID válido', () => {
    assert.match(uuid(), /^🆔 [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

describe('pareamento sem Shell', () => {
  test('config normaliza WHATSAPP_PAIR_PHONE para dígitos', () => {
    const config = loadConfig({ WHATSAPP_PAIR_PHONE: '+55 (21) 97988-0921', DATABASE_PATH: '/tmp/x.db' });
    assert.equal(config.whatsapp.pairPhone, '5521979880921');
  });

  test('config deixa pairPhone vazio por padrão', () => {
    const config = loadConfig({ DATABASE_PATH: '/tmp/x.db' });
    assert.equal(config.whatsapp.pairPhone, '');
  });

  test('gateway gera código de pareamento e valida o número', async () => {
    const calls = [];
    const fakeSock = {
      ev: { on() {} },
      requestPairingCode: async (phone) => {
        calls.push(phone);
        return 'ABCD-1234';
      },
      end() {},
    };
    const gateway = createBaileysGateway({
      connect: async () => ({ sock: fakeSock }),
      config: loadConfig({ DATABASE_PATH: '/tmp/x.db' }),
    });
    await gateway.start();

    const result = await gateway.requestPairingCode('+55 21 97988-0921');
    assert.deepEqual(result, { code: 'ABCD-1234', registered: false });
    assert.deepEqual(calls, ['5521979880921']);

    await assert.rejects(() => gateway.requestPairingCode('123'), /formato internacional/);
    await gateway.stop();
  });
});
