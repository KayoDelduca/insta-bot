# cliente-insta-bot

Automação de Reels no Instagram — 2 contas, 6 posts/dia, 100% via GitHub Actions.
O computador fica desligado; o GitHub publica, salva o progresso e renova os tokens.

Guia completo (passo a passo com prints de onde clicar): veja o documento
"Insta Bot — passo a passo do automático" entregue junto com este zip.

## Comandos

| Comando | O que faz |
| --- | --- |
| `node src/auth.js a` / `b` | Autoriza a conta e salva token + user id no `.env` |
| `npm run status` | Mostra as contas e confirma que os tokens funcionam |
| `node src/generate-calendar.js 2026-11-02 [a,b]` | Gera `calendar-ab-2026-11-02.json` com 7 dias × 6 horários (não mexe no `calendar.json`) |
| `node src/add-posts.js <arquivo>` | Junta os posts do arquivo no `calendar.json` sem apagar nada |
| `npm run bulk-upload` | Sobe os vídeos de `content-a/` e `content-b/` para o Cloudinary e grava `media_url` |
| `npm run check` | Confere se o calendário está pronto (legendas, mídia, datas) |
| `npm run schedule:dry` | Simula o que o bot publicaria agora, sem publicar |
| `npm run schedule` | Publica de verdade os posts do horário atual (é o que o Actions roda) |
| `npm run refresh-token` | Renova os tokens localmente (no GitHub isso é automático) |
| `node src/upload.js video.mp4 pasta` | Upload avulso de um arquivo para o Cloudinary |
| `npm run varredura` | Varre **todos** os comentários de todas as contas e **apaga** os negativos (xingamento, reclamação, golpe, "não recebi"...) — log em `logs/` |

## Rotina semanal

```
git pull
node src/generate-calendar.js <segunda-feira>
# coloque os vídeos em content-a/reel-01.mp4 ... reel-42.mp4 e content-b/...
# edite as legendas em calendar-ab-<segunda-feira>.json
node src/add-posts.js calendar-ab-<segunda-feira>.json
npm run bulk-upload
npm run check
git add calendar.json && git commit -m "semana X" && git push
```

## Secrets necessários no GitHub (Settings → Secrets and variables → Actions)

`ACCOUNT_A_LONG_LIVED_TOKEN`, `ACCOUNT_A_INSTAGRAM_USER_ID`,
`ACCOUNT_B_LONG_LIVED_TOKEN`, `ACCOUNT_B_INSTAGRAM_USER_ID`,
`ACCOUNT_C_…` / `ACCOUNT_D_…` (opcionais — contas backup, veja abaixo),
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`,
`GH_PAT` (fine-grained token com *Secrets: Read and write* — obrigatório para a renovação automática).

Em Settings → Actions → General, marque **Read and write permissions**.

## Contas backup (C e D)

C usa os vídeos da A e D usa os vídeos da B, com **legenda e calendário próprios**
(6 reels/dia por 7 dias, stories incluídos). Para montar uma semana:

```
git pull
node src/generate-calendar.js <data-inicio> c,d --videos-de <data do 1º vídeo da A/B>
# escreva as legendas em calendar-cd-<data-inicio>.json (diferentes das contas A/B)
node src/add-posts.js calendar-cd-<data-inicio>.json
npm run check        # avisa se alguma legenda ficou igual à da conta de origem
git add calendar.json && git commit -m "backup semana X" && git push
```

O `media_url` do Cloudinary é copiado da conta de origem — não sobe vídeo de novo.
Secrets: `ACCOUNT_C_LONG_LIVED_TOKEN`, `ACCOUNT_C_INSTAGRAM_USER_ID` (e D).
Autorizar: `node src/auth.js c` / `node src/auth.js d`.

## Horários (America/Sao_Paulo)

10:00 · 12:30 · 15:00 · 17:30 · 20:00 · 22:30 — se o cron do GitHub atrasar ou pular um horário, o bot publica o post atrasado na execução seguinte (1 post por conta por vez, com no mínimo 60 min entre posts da mesma conta, até 3 dias de atraso)
e nunca publica o mesmo post duas vezes.

## Varredura de comentários

O bot roda 4x por dia (GitHub Actions) e apaga todo comentário negativo —
xingamento, acusação de golpe, reclamação de entrega/produto, "não recomendo" etc. —
em todas as contas, de qualquer pessoa, sem exceção. Cada apagado fica registrado
em `logs/varredura-<conta>-<data>.jsonl` (commitado pelo próprio Actions).

Para rodar na hora: `npm run varredura` (todas as contas) ou `node src/varredura-comentarios.js a` (só uma).

O token precisa da permissão de comentários. Se der erro de permissão, reautorize:

```
node src/auth.js a --comentarios
node src/auth.js b --comentarios
```

## Webhook — apagamento instantâneo de comentários negativos

A leitura de comentários (`GET /media/comments`) está quebrada por um bug do Meta
(retorna vazio mesmo com permissão correta) — sem prazo de correção. O webhook é o
caminho que funciona: o Instagram **empurra** cada comentário novo em tempo real,
com texto e id, e um Cloudflare Worker classifica e apaga o negativo na hora.

### 1. Criar o worker (Cloudinary do webhook — camada grátis)

1. Crie conta em [dash.cloudflare.com](https://dash.cloudflare.com) (se não tiver)
2. **Workers & Pages → Create → Create Worker** — nome qualquer (ex: `insta-moderar`) → **Deploy**
3. **Edit code**: apague tudo, cole o conteúdo de `webhook/worker.js` → **Deploy**
4. **Settings → Variables and Secrets** → adicionar:
   | Tipo | Nome | Valor |
   |---|---|---|
   | Secret | `VERIFY_TOKEN` | uma frase qualquer (ex: `verifica-insta-2026`) |
   | Secret | `APP_SECRET` | o **Meta App Secret** do app (o mesmo do `.env`) |
   | Secret | `AUTH_TOKEN` | outra frase qualquer (ex: `log-insta-2026`) |
   | Secret | `IG_TOKEN_B` | `ACCOUNT_B_LONG_LIVED_TOKEN` do `.env` |
   | Secret | `IG_TOKEN_A` | idem, quando a conta A for reautorizada |
5. **Settings → Bindings → Add → KV namespace** → criar namespace `COMMENTS`
   e dar a ele o nome de variável **COMMENTS** → Deploy

A URL do worker (ex: `https://insta-moderar.<sua-conta>.workers.dev`) é o callback.

### 2. Cadastrar o webhook no Meta

1. [developers.facebook.com/apps](https://developers.facebook.com/apps) → seu app →
   **Instagram → API setup with Instagram login**
2. Na seção de **Webhooks** → **Configure**:
   - Callback URL: a URL do worker + `/webhook`
   - Verify token: a mesma frase do `VERIFY_TOKEN`
   - **Verify and save**
3. **Manage** → assinar o campo **comments** (e `live_comments`, se quiser)
4. Teste comente algo num post: `GET https://<worker>/log?token=<AUTH_TOKEN>` deve
   mostrar o comentário — e negativos são apagados em segundos

### 3. Contas novas

Sempre que reautorizar uma conta (`node src/auth.js x --comentarios`), adicione o
token novo como secret `IG_TOKEN_X` no worker — assim ela entra na moderação instantânea.

Os logs ficam no KV do worker (últimos 500) e podem ser vistos em
`GET https://<worker>/log?token=<AUTH_TOKEN>`.

## Campos do `calendar.json`

```json
{
  "id": "a-d1-01",
  "account": "a",
  "date": "2026-11-02",
  "time": "10:00",
  "type": "reel",
  "caption": "Legenda...\n\n#hashtags",
  "media": "content-a/reel-01.mp4",
  "media_url": "https://res.cloudinary.com/.../a-d1-01.mp4",
  "status": "pending"
}
```

- `status`: `pending` → `published` | `skipped` (legenda não editada) | `failed` (3 tentativas). Para tentar de novo, volte para `pending`.
- `last_error`, `attempts`, `posted_at`, `instagram_id` são preenchidos pelo bot.
- `type` pode ser `reel` (vídeo) ou `image` (foto).
