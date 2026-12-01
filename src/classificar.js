/**
 * classificar.js — Léxico de negativos e classificador de comentarios
 *
 * Compartilhado por varredura-comentarios.js e pelo worker do webhook
 * (webhook/worker.js — copia embutida, mantenha as duas iguais).
 *
 * O texto é normalizado (minusculo, sem acento, sem pontuacao, letras
 * dobradas colapsadas) e comparado contra o lexico. Termos sem espaco
 * casam como radicais: "pessim" pega pessimo/pessima/pessimos. Frases
 * casam exatas. Emojis casam no texto bruto.
 */

export const NEGATIVOS = [
  // xingamentos e insultos
  'idiota', 'imbecil', 'burro', 'burra', 'otario', 'otaria', 'babaca',
  'arrombado', 'arrombada', 'desgraca', 'desgracado', 'desgracada',
  'merda', 'bosta', 'lixo', 'escoria', 'canalha', 'fdp', 'puta que pariu',
  'putaquepariu', 'caralho', 'porra', 'vagabundo', 'vagabunda', 'vadia',
  'corno', 'corna', 'trouxa', 'trouxo', 'mongoloide', 'retardado',
  'pilantra', 'picareta', 'vigarista', 'safado', 'safada',
  // acusacoes de golpe / roubo / fraude
  'golp', 'fraud', 'estelionat', 'calote', 'caloti', 'ladrao', 'ladroe',
  'ladra', 'roubou', 'roubo', 'furto', 'enganou', 'enganacao', 'mentira',
  'mentiroso', 'mentirosa', 'falcatrua', 'procon', 'consumidor gov',
  'reclamacao', 'reclamar', 'boicote', 'denuncia',
  // produto / atendimento / entrega
  'pessim', 'horrivel', 'odiei', 'odeio', 'detestei', 'detesto', 'ruim',
  'ruins', 'ruin', 'nojento', 'nojenta', 'podre', 'feio', 'feia',
  'horroroso', 'horrorosa', 'decepcion', 'frustr', 'arrependid',
  'me arrependi', 'quebr', 'defeito', 'defeituos', 'rasgou', 'rasgado',
  'manchou', 'manchada', 'desbotou', 'desbotada', 'desbotado', 'vazou',
  'vazando', 'furada', 'furadao', 'nao funciona', 'nao funcionou',
  'parou de funcionar', 'nao veio', 'nao chegou', 'nunca chegou',
  'nao recebi', 'nunca recebi', 'ainda nao recebi', 'atrasado', 'atrasou',
  'atraso', 'demora', 'demorou', 'demorado', 'demora demais',
  'demorou demais', 'devolva', 'devolvam', 'devolucao', 'reembolso',
  'estorno', 'meu dinheiro de volta', 'dinheiro de volta',
  'dinheiro jogado fora', 'dinheiro no lixo', 'perdi meu dinheiro',
  'perdi dinheiro', 'joguei dinheiro', 'nao recomendo', 'nao compro',
  'nao comprem', 'nao comprem nunca', 'nunca mais compro', 'nunca mais',
  'nao indico', 'nao gostei', 'nao gosto', 'nao curti', 'nao vale',
  'nao vale a pena', 'nao serve', 'nao serviu', 'nao achei bom',
  'nao e bom', 'muito caro', 'muito cara', 'caro demais', 'cara demais',
  'pessima qualidade', 'qualidade pessima', 'pessimo atendimento',
  'atendimento pessimo',
  // ingles
  'scam', 'trash', 'garbage', 'terrible', 'awful', 'worst', 'sucks',
  'shit', 'piece of shit', 'never arrived', 'never received', 'refund',
  'dont buy', 'don t buy', 'do not buy', 'broke', 'broken',
  'disappointed', 'hate',
  // espanhol
  'estafa', 'estafador', 'pesimo', 'pesima', 'basura', 'porqueria',
  'no llego', 'nunca llego', 'arrepentido', 'arrepentida',
  'no lo recomiendo', 'no compren',
];

export const EMOJIS_NEGATIVOS = ['😡', '🤬', '👎', '💔'];

export function normalize(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])\1{2,}/g, '$1') // "pesssimooo" → "pessimo"
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Retorna o termo que classificou o comentario como negativo, ou null.
 */
export function classificar(text) {
  if (!text) return null;

  const bruto = text.toLowerCase();
  for (const emoji of EMOJIS_NEGATIVOS) {
    if (bruto.includes(emoji)) return emoji;
  }

  const norm = normalize(text);
  if (!norm) return null;

  const comMoldura = ` ${norm} `;
  for (const termo of NEGATIVOS) {
    if (termo.includes(' ')) {
      if (comMoldura.includes(` ${termo} `)) return termo;
    } else if (new RegExp(`\\b${termo}\\w*\\b`).test(norm)) {
      return termo;
    }
  }
  return null;
}
