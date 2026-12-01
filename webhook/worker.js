/**
 * webhook/worker.js — Cloudflare Worker: moderação instantânea de comentários
 *
 * O Instagram empurra cada comentário novo para este worker (webhook
 * `comments` do app no Meta). O worker classifica com o mesmo léxico da
 * varredura (src/classificar.js — mantenha as cópias iguais) e APAGA na
 * hora todo comentário negativo. Cada evento fica registrado no KV.
 *
 * IMPORTANTE: a leitura de comentários (GET /media/comments) está quebrada
 * por um bug do Meta — o webhook é o único canal que entrega texto + id dos
 * comentários novos. Comentários antigos voltam a ser cobertos pela
 * varredura agendada quando o Meta consertar a leitura.
 *
 * Variáveis/Secrets (Workers → Settings → Variables and Secrets):
 *   VERIFY_TOKEN  — string qualquer; a mesma no campo "Verify token" do
 *                   webhook no painel do Meta
 *   APP_SECRET    — o Meta App Secret do app (para validar a assinatura
 *                   X-Hub-Signature-256)
 *   AUTH_TOKEN    — string qualquer; protege GET /log
 *   IG_TOKEN_A, IG_TOKEN_B, IG_TOKEN_G, ... — tokens de longa duração das
 *                   contas (os mesmos do .env / secrets do GitHub)
 *
 * Endpoints:
 *   GET  /webhook  — verificação do webhook (hub.challenge)
 *   POST /webhook  — eventos do Instagram (assina X-Hub-Signature-256)
 *   GET  /log?token=AUTH_TOKEN — registros (mais recentes primeiro)
 *
 * Bind: KV namespace com o nome de variável "COMMENTS".
 * Não espera retorno do DELETE: responde 200 rápido pro Meta e apaga em
 * paralelo (o Meta reenvia o evento se demorar).
 */

const API = 'https://graph.instagram.com/v24.0';

// --- Léxico: cópia de src/classificar.js — mantenha as duas iguais ---------
const NEGATIVOS = [
  'idiota', 'imbecil', 'burro', 'burra', 'otario', 'otaria', 'babaca',
  'arrombado', 'arrombada', 'desgraca', 'desgracado', 'desgracada',
  'merda', 'bosta', 'lixo', 'escoria', 'canalha', 'fdp', 'puta que pariu',
  'putaquepariu', 'caralho', 'porra', 'vagabundo', 'vagabunda', 'vadia',
  'corno', 'corna', 'trouxa', 'trouxo', 'mongoloide', 'retardado',
  'pilantra', 'picareta', 'vigarista', 'safado', 'safada',
  'golp', 'fraud', 'estelionat', 'calote', 'caloti', 'ladrao', 'ladroe',
  'ladra', 'roubou', 'roubo', 'furto', 'enganou', 'enganacao', 'mentira',
  'mentiroso', 'mentirosa', 'falcatrua', 'procon', 'consumidor gov',
  'reclamacao', 'reclamar', 'boicote', 'denuncia',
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
  'scam', 'trash', 'garbage', 'terrible', 'awful', 'worst', 'sucks',
  'shit', 'piece of shit', 'never arrived', 'never received', 'refund',
  'dont buy', 'don t buy', 'do not buy', 'broke', 'broken',
  'disappointed', 'hate',
  'estafa', 'estafador', 'pesimo', 'pesima', 'basura', 'porqueria',
  'no llego', 'nunca llego', 'arrepentido', 'arrepentida',
  'no lo recomiendo', 'no compren',
];

const EMOJIS_NEGATIVOS = ['😡', '🤬', '👎', '💔'];

function normalize(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])\1{2,}/g, '$1')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classificar(text) {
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
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/webhook') {
      if (request.method === 'GET') {
        const params = url.searchParams;
        if (params.get('hub.mode') === 'subscribe' && params.get('hub.verify_token') === env.VERIFY_TOKEN) {
          return new Response(params.get('hub.challenge'));
        }
        return new Response('Forbidden', { status: 403 });
      }

      if (request.method === 'POST') {
        const raw = await request.text();
        if (!(await assinaturaValida(raw, request.headers.get('X-Hub-Signature-256'), env.APP_SECRET))) {
          return new Response('Forbidden', { status: 403 });
        }

        let payload;
        try {
          payload = JSON.parse(raw);
        } catch {
          return new Response('OK'); // body ininteligível — não faz o Meta reenviar em loop
        }

        if (payload.object === 'instagram') {
          const eventos = [];
          for (const entry of payload.entry || []) {
            for (const change of entry.changes || []) {
              const v = change.value;
              if (change.field === 'comments' && v && v.id) {
                eventos.push({
                  id: String(v.id),
                  text: v.text || '',
                  username: (v.from && v.from.username) || '',
                  media: (v.media && v.media.id) || '',
                  account: entry.id || '',
                });
              }
            }
          }
          // Não espera o processamento terminar: o Meta exige resposta rápida
          // e reenvia o evento se ela demorar.
          if (eventos.length > 0) {
            event.waitUntil(processar(env, eventos));
          }
        }
        return new Response('OK');
      }
    }

    if (url.pathname === '/log' && request.method === 'GET') {
      if (url.searchParams.get('token') !== env.AUTH_TOKEN) {
        return new Response('Forbidden', { status: 403 });
      }
      const limite = Math.min(Number(url.searchParams.get('limite')) || 100, 500);
      const registros = [];
      let cursor;
      do {
        const page = await env.COMMENTS.list({ prefix: 'log:', cursor, limit: 1000 });
        for (const k of page.keys) {
          const v = await env.COMMENTS.get(k.name);
          if (v) registros.push(JSON.parse(v));
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      registros.sort((a, b) => (a.at < b.at ? 1 : -1));
      return Response.json(registros.slice(0, limite));
    }

    return new Response('Not found', { status: 404 });
  },
};

async function assinaturaValida(raw, header, secret) {
  if (!header || !header.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return header === 'sha256=' + hex;
}

/**
 * Classifica cada comentário; negativo → tenta apagar com cada token
 * configurado (o dono do post aceita o DELETE; os outros devolvem erro).
 * Tudo vira registro no KV.
 */
async function processar(env, eventos) {
  const tokens = Object.keys(env)
    .filter((k) => k.startsWith('IG_TOKEN_'))
    .map((k) => env[k]);

  for (const ev of eventos) {
    const termo = classificar(ev.text);
    const registro = {
      at: new Date().toISOString(),
      comment_id: ev.id,
      media: ev.media,
      account: ev.account,
      username: ev.username,
      text: ev.text,
      matched: termo,
    };

    if (termo && tokens.length > 0) {
      for (const token of tokens) {
        try {
          const res = await fetch(`${API}/${ev.id}?access_token=${token}`, { method: 'DELETE' });
          const j = await res.json();
          if (j.success === true) {
            registro.outcome = 'apagado';
            break;
          }
          registro.erro = j.error && j.error.message;
        } catch (e) {
          registro.erro = String(e);
        }
      }
      if (!registro.outcome) registro.outcome = 'falha ao apagar';
    } else {
      registro.outcome = termo ? 'sem token' : 'mantido';
    }

    const chave = `log:${registro.at}:${ev.id}`;
    await env.COMMENTS.put(chave, JSON.stringify(registro));
    await podar(env);
  }
}

/** Mantém no máximo 500 registros (chaves log: ordenam por ISO timestamp) */
async function podar(env) {
  const page = await env.COMMENTS.list({ prefix: 'log:', limit: 1000 });
  if (page.list_complete && page.keys.length <= 500) return;
  const excedentes = page.keys.slice(0, Math.max(0, page.keys.length - 500));
  for (const k of excedentes) {
    await env.COMMENTS.delete(k.name);
  }
}
