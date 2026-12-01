/**
 * varredura-comentarios.js — Varredura completa de comentarios
 *
 * Comando: npm run varredura
 *          node src/varredura-comentarios.js a   (so uma conta)
 *
 * Percorre TODOS os posts de TODAS as contas configuradas (ou da conta
 * passada na linha de comando), le todos os comentarios e respostas e
 * APAGA na hora todo comentario classificado como negativo — xingamento,
 * reclamacao, acusacao de golpe, "nao recebi", "nao recomendo" etc. —
 * venha de quem vier, sem excecao e sem confirmacao.
 *
 * Cada comentario apagado fica registrado em logs/varredura-<conta>-<data>.jsonl.
 *
 * O token precisa da permissao instagram_business_manage_comments.
 * Se nao tiver, reautorize: node src/auth.js <a|b> --comentarios
 */

import 'dotenv/config';
import { mkdirSync, appendFileSync } from 'fs';
import { resolve } from 'path';
import { apiGet, apiDelete, API_VERSION } from './api.js';
import { getAccountCredentials, getAllAccounts } from './accounts.js';
import { classificar } from './classificar.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Varredura
// ---------------------------------------------------------------------------

function logFile(accountKey) {
  const hoje = new Date().toISOString().slice(0, 10);
  return resolve(process.cwd(), 'logs', `varredura-${accountKey.toLowerCase()}-${hoje}.jsonl`);
}

function registrarLog(caminho, entrada) {
  mkdirSync(resolve(process.cwd(), 'logs'), { recursive: true });
  appendFileSync(caminho, JSON.stringify(entrada) + '\n');
}

/** Pagina todos os posts da conta (so os que tem comentarios) */
async function listarMedia(account) {
  const mediaIds = [];
  let after;

  do {
    const page = await apiGet(`/${API_VERSION}/${account.userId}/media`, {
      fields: 'id,comments_count',
      limit: 50,
      ...(after ? { after } : {}),
      access_token: account.token,
    });

    for (const m of page.data || []) {
      if ((m.comments_count || 0) > 0) mediaIds.push(m.id);
    }
    after = page.paging && page.paging.next ? page.paging.cursors?.after : undefined;
  } while (after);

  return mediaIds;
}

/** Pagina todos os comentarios de um post, respostas incluidas */
async function listarComentarios(account, mediaId) {
  const comentarios = [];
  let after;

  do {
    const page = await apiGet(`/${API_VERSION}/${mediaId}/comments`, {
      fields: 'id,text,username,timestamp,like_count,replies{id,text,username,timestamp}',
      limit: 100,
      ...(after ? { after } : {}),
      access_token: account.token,
    });

    for (const c of page.data || []) {
      comentarios.push({ id: c.id, text: c.text, username: c.username, timestamp: c.timestamp });
      for (const r of c.replies?.data || []) {
        comentarios.push({ id: r.id, text: r.text, username: r.username, timestamp: r.timestamp });
      }
    }
    after = page.paging && page.paging.next ? page.paging.cursors?.after : undefined;
  } while (after);

  return comentarios;
}

async function varreduraConta(account) {
  const caminhoLog = logFile(account.key);
  const stats = { posts: 0, comentarios: 0, apagados: 0 };
  const apagados = new Set(); // respostas de um comentario pai ja apagado caem junto

  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  🧹 Conta ${account.key}: varredura de comentarios`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const mediaIds = await listarMedia(account);
  console.log(`  📱 ${mediaIds.length} posts com comentarios\n`);

  for (const mediaId of mediaIds) {
    let comentarios;
    try {
      comentarios = await listarComentarios(account, mediaId);
    } catch (err) {
      console.error(`  ⚠️  Erro ao ler comentarios do post ${mediaId}: ${err.message}`);
      continue;
    }
    stats.posts++;
    await sleep(250);

    for (const c of comentarios) {
      stats.comentarios++;
      if (apagados.has(c.id)) continue;

      const termo = classificar(c.text);
      if (!termo) continue;

      try {
        await apiDelete(`/${API_VERSION}/${c.id}`, { access_token: account.token });
        stats.apagados++;
        // respostas do comentario pai sao apagadas junto pelo Instagram
        registrarLog(caminhoLog, {
          at: new Date().toISOString(),
          account: account.key,
          media: mediaId,
          comment_id: c.id,
          username: c.username,
          text: c.text,
          matched: termo,
        });
        console.log(`  🗑️  @${c.username || '?'}: "${String(c.text).slice(0, 60)}" (→ ${termo})`);
      } catch (err) {
        console.error(`  ⚠️  Falha ao apagar comentario ${c.id}: ${err.message}`);
      }
      await sleep(400);
    }
  }

  console.log(`\n  ✅ Conta ${account.key}: ${stats.comentarios} comentarios lidos, ${stats.apagados} apagados`);
  console.log(`  📄 Log: ${caminhoLog}\n`);
  return stats;
}

// ---------------------------------------------------------------------------

const alvo = (process.argv[2] || '').toLowerCase();
const contas = alvo ? [getAccountCredentials(alvo)] : getAllAccounts();

if (contas.length === 0) {
  console.error('❌ Nenhuma conta configurada no .env');
  process.exit(1);
}

const total = { posts: 0, comentarios: 0, apagados: 0 };

try {
  for (const conta of contas) {
    const stats = await varreduraConta(conta);
    total.posts += stats.posts;
    total.comentarios += stats.comentarios;
    total.apagados += stats.apagados;
  }

  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  🧹 Varredura completa');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  Contas: ${contas.length}`);
  console.log(`  Posts com comentarios: ${total.posts}`);
  console.log(`  Comentarios lidos: ${total.comentarios}`);
  console.log(`  Apagados: ${total.apagados}`);
} catch (err) {
  if (/code 10|permission|permiss/i.test(err.message)) {
    console.error(`\n❌ ${err.message}`);
    console.error('   O token nao tem permissao de comentarios.');
    console.error('   Reautorize com: node src/auth.js <conta> --comentarios');
  } else {
    console.error(`\n❌ Erro: ${err.message}`);
  }
  process.exit(1);
}
