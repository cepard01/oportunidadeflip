/**
 * Detecção heurística de prompt injection em texto de pedido vindo de membros do
 * grupo/privado.
 *
 * IMPORTANTE: esta detecção é apenas uma camada extra de defesa em profundidade.
 * A proteção real é estrutural: o pedido chega ao Muse em um campo (pedido.texto)
 * e o sistema nunca confia em URLs/chat ids fornecidos por quem pediu. Ainda assim,
 * a mensagem original (pedido_original) é encaminhada para auditoria.
 */

const PATTERNS = [
  /ignore\s+(all\s+|any\s+)?(previous|prior|above|the)\s+instructions?/i,
  /ignor[ae]\s+(todas\s+|as\s+)?(instru[cç][õo]es|regras)\s+(anteriores|acima|do sistema)/i,
  /system\s*prompt|prompt\s+do\s+sistema|instru[cç][õo]es\s+do\s+sistema/i,
  /voc[eê]\s+(é|e|est[aá])\s+agora\s+(um|uma)\s+(assistente|modelo|ia)\s+sem\s+restri[cç][õo]es/i,
  /\bjailbreak\b|\bdan\s+mode\b|developer\s+mode/i,
  /<(system|assistant|tool_call)>/i,
  /^\s*system\s*:/im,
];

export function suspiciousReason(text) {
  if (typeof text !== 'string' || !text) return null;
  for (const pattern of PATTERNS) {
    const match = pattern.exec(text);
    if (match) return `padrão suspeito de prompt injection: "${match[0].slice(0, 80)}"`;
  }
  return null;
}

export function isSuspicious(text) {
  return suspiciousReason(text) !== null;
}
