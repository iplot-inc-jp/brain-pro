#!/usr/bin/env node
/**
 * 添付・画面の画像・取り込んだ原本を、公開の保管庫から非公開の保管庫へ移す。
 *
 * API と画面は受け渡し口（/api/…/:id/file）しか返さなくなったが、これまでに渡った公開の URL は、
 * ファイルが公開の保管庫にある限り、ログインしなくても開ける。ここでは非公開の保管庫に写し、
 * DB の値を `private-file:<場所>` に書き換える。公開の側を消すのは、別の段（--delete-old）で行う。
 *
 * 使い方（どれも backend で実行する。まず何も変えない確認から）:
 *   node --env-file=<env> scripts/files-to-private.mjs                          … 件数を数えるだけ
 *   node --env-file=<env> scripts/files-to-private.mjs --apply --log <記録.json> [--limit 1]
 *                                                                               … 写して、DB を書き換える（公開の側は残す）
 *   node --env-file=<env> scripts/files-to-private.mjs --rollback --log <記録.json>
 *                                                                               … DB を元の URL に戻す（公開の側を消す前だけ）
 *   node --env-file=<env> scripts/files-to-private.mjs --delete-old --log <記録.json>
 *                                                                               … 公開の側のファイルを消す（元に戻せない）
 *
 * 環境変数: DATABASE_URL、PRIVATE_BLOB_READ_WRITE_TOKEN（--apply・--delete-old）、
 *           BLOB_READ_WRITE_TOKEN（--delete-old。数えるだけのときも、あれば DB に無いファイルを数える）
 *
 * 順番: `private-file:` を読めるコード（backend と frontend）を本番に出してから --apply する。
 * 途中で止まっても、同じ記録でもう一度流せば続きから進む。使い方の動画（guide/）は公開のままにするので触らない。
 * 記録にはファイル名が入るので、リポジトリに入れない。
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PUBLIC = /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//;

/** 公開の URL が入る列。同じファイルを複数の行が指す（スクリーンショット → 添付 → ナレッジ文書）ので、URL ごとに全部替える */
export const COLUMNS = [
  ['attachments', 'blob_url'],
  ['page_screenshots', 'blob_url'],
  ['screen_images', 'blob_url'],
  ['IngestionFile', 'blobUrl'],
  ['KnowledgeDocument', 'blobUrl'],
  ['KnowledgeDocumentPage', 'sourceBlobUrl'],
];
/** 行の控えなど、JSON の中に入っている列。⌘Z で戻した行が、消えたファイルを指さないようにする */
export const JSON_COLUMNS = [
  ['operation_records', 'changes'],
  ['IngestionFile', 'pageImageUrls'],
];
const LIKE = '%.public.blob.vercel-storage.com/%';
const inJson = (value) => JSON.stringify(value).slice(1, -1);
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;

/** from を指している所を、すべて to に替える。替えた行の数を返す。途中で失敗したら、どれも替えない。 */
export async function repoint(db, from, to) {
  let changed = 0;
  await db.query('BEGIN');
  try {
    for (const [table, column] of COLUMNS) {
      changed += (await db.query(`UPDATE "${table}" SET "${column}" = $2 WHERE "${column}" = $1`, [from, to])).rowCount;
    }
    for (const [table, column] of JSON_COLUMNS) {
      // 値の全体が一致する所だけ（引用符ごと）替える。似た名前のファイルを巻き込まない
      changed += (
        await db.query(
          `UPDATE "${table}" SET "${column}" = replace("${column}"::text, $1, $2)::jsonb WHERE strpos("${column}"::text, $1) > 0`,
          [`"${inJson(from)}"`, `"${inJson(to)}"`],
        )
      ).rowCount;
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  return changed;
}

/** DB が指している、公開の URL の一覧（重なりなし）。 */
export async function publicUrls(db) {
  const urls = new Set();
  for (const [table, column] of COLUMNS) {
    const { rows } = await db.query(`SELECT DISTINCT "${column}" AS url FROM "${table}" WHERE "${column}" LIKE $1`, [LIKE]);
    rows.forEach(({ url }) => PUBLIC.test(url) && urls.add(url));
  }
  return [...urls];
}

async function references(db, url) {
  let count = 0;
  for (const [table, column] of COLUMNS) {
    count += (await db.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "${column}" = $1`, [url])).rows[0].n;
  }
  for (const [table, column] of JSON_COLUMNS) {
    count += (await db.query(`SELECT count(*)::int AS n FROM "${table}" WHERE strpos("${column}"::text, $1) > 0`, [`"${inJson(url)}"`])).rows[0].n;
  }
  return count;
}

export async function countOnly(db, blob, publicToken) {
  console.log('公開の URL が入っている行:');
  for (const [table, column] of [...COLUMNS, ...JSON_COLUMNS]) {
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "${column}"::text LIKE $1`, [LIKE]);
    console.log(`  ${table}.${column}: ${rows[0].n}`);
  }
  // 決まった列のほかに、本文などへ貼られた URL。公開の側を消すと開けなくなるので、先に知らせる
  const { rows: others } = await db.query(
    `SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c
       JOIN information_schema.tables i USING (table_schema, table_name)
      WHERE c.table_schema = current_schema() AND i.table_type = 'BASE TABLE' AND c.data_type IN ('text', 'character varying', 'json', 'jsonb')`,
  );
  const known = new Set([...COLUMNS, ...JSON_COLUMNS].map(([table, column]) => `${table}.${column}`));
  console.log('ほかの列（このスクリプトでは替えない）:');
  for (const { t, c } of others) {
    if (known.has(`${t}.${c}`)) continue;
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM "${t}" WHERE "${c}"::text LIKE $1`, [LIKE]);
    if (rows[0].n > 0) console.log(`  ${t}.${c}: ${rows[0].n}`);
  }
  const urls = await publicUrls(db);
  console.log(`写すファイル: ${urls.length} 個`);
  if (publicToken) {
    // 行を消してもファイルは残る。DB から指されていないものは --apply の対象にならない
    const used = new Set(urls);
    const orphans = {};
    let cursor;
    do {
      const page = await blob.list({ token: publicToken, cursor, limit: 1000 });
      for (const { url, pathname, size } of page.blobs) {
        if (used.has(url) || pathname.startsWith('guide/')) continue;
        const folder = pathname.includes('/') ? pathname.split('/')[0] : '（直下）';
        orphans[folder] ??= { 個: 0, bytes: 0 };
        orphans[folder].個 += 1;
        orphans[folder].bytes += size;
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    console.log('公開の保管庫にあるが、DB から指されていないファイル（使い方の動画を除く。写したあとの元のファイルも含む）:');
    for (const [folder, { 個, bytes }] of Object.entries(orphans)) console.log(`  ${folder}: ${個} 個・${mb(bytes)}`);
  }
  console.log('\n数えただけで、何も変えていません。');
}

export async function apply(db, blob, token, log, save, limit) {
  const targets = (await publicUrls(db)).slice(0, limit);
  console.log(`${targets.length} 個を写します`);
  let moved = 0;
  let skipped = 0;
  for (const from of targets) {
    const pathname = decodeURIComponent(new URL(from).pathname.slice(1));
    const res = await fetch(from);
    if (!res.ok || !res.body) {
      skipped += 1;
      console.log(`読めないので飛ばします（HTTP ${res.status}）`);
      continue;
    }
    // 流しながら送ると、通信が途切れたときにやり直せない。先に読み切ってから送る
    const bytes = Buffer.from(await res.arrayBuffer());
    const size = Number(res.headers.get('content-length')) || bytes.length;
    // 写し先は同じ場所。やり直しても増えない
    const stored = await blob.put(pathname, bytes, {
      access: 'private',
      token,
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: res.headers.get('content-type') ?? 'application/octet-stream',
      multipart: true,
    });
    if (!new URL(stored.url).hostname.endsWith('.private.blob.vercel-storage.com')) {
      throw new Error('写し先が非公開の保管庫ではありません。PRIVATE_BLOB_READ_WRITE_TOKEN を確かめてください');
    }
    const head = await blob.head(stored.pathname, { token });
    if (size && head.size !== size) throw new Error(`大きさが合いません（元 ${size}・写し ${head.size}）`);
    const to = `private-file:${stored.pathname}`;
    // DB を替える前に書く。替えた直後に止まっても、記録から戻せる
    const entry = log.moved.find((m) => m.from === from) ?? log.moved[log.moved.push({ from }) - 1];
    Object.assign(entry, { to, size: head.size, at: new Date().toISOString() });
    save();
    const rows = await repoint(db, from, to);
    moved += 1;
    console.log(`${moved}/${targets.length} ${mb(head.size)}（${rows} 行）`);
  }
  console.log(`\n${moved} 個を写して、DB を書き換えました。飛ばしたもの ${skipped} 個。画面で開けることを確かめてから --delete-old へ進みます。`);
}

export async function rollback(db, log) {
  let rows = 0;
  for (const m of log.moved) {
    if (m.deletedAt) console.log('公開の側を消したファイルは戻せないので、飛ばします');
    else rows += await repoint(db, m.to, m.from);
  }
  console.log(`DB の ${rows} 行を、元の URL に戻しました`);
}

export async function deleteOld(db, blob, publicToken, privateToken, log, save) {
  let deleted = 0;
  for (const m of log.moved) {
    if (m.deletedAt) continue;
    if ((await references(db, m.from)) > 0) {
      console.log('DB がまだ元の URL を指しているので、消しません');
      continue;
    }
    // 写しが確かにあるときだけ消す
    const copy = await blob.head(m.to.slice('private-file:'.length), { token: privateToken });
    if (copy.size !== m.size) throw new Error('写しの大きさが記録と違います');
    await blob.del(m.from, { token: publicToken });
    m.deletedAt = new Date().toISOString();
    save();
    deleted += 1;
  }
  console.log(`公開の保管庫から ${deleted} 個を消しました`);
}

async function main() {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const modes = ['--apply', '--rollback', '--delete-old'].filter((name) => args.includes(name));
  const known = [...modes, '--log', value('--log'), '--limit', value('--limit')];
  const unknown = args.filter((arg) => !known.includes(arg));
  if (unknown.length > 0) throw new Error(`知らない指定です: ${unknown.join(' ')}`);
  if (modes.length > 1) throw new Error('--apply / --rollback / --delete-old は 1 つだけ指定します');
  const [mode] = modes;
  const limit = args.includes('--limit') ? Number(value('--limit')) : Infinity;
  if (Number.isNaN(limit)) throw new Error('--limit は数で指定します');
  const file = value('--log');
  if (mode && !file) throw new Error('--log <記録.json> が必要です');
  if (mode && mode !== '--apply' && !existsSync(file)) throw new Error('記録のファイルがありません');
  const log = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { moved: [] };
  const save = () => writeFileSync(file, JSON.stringify(log, null, 2), { mode: 0o600 });
  const env = (name) => {
    const found = process.env[name]?.trim();
    if (!found) throw new Error(`${name} がありません`);
    return found;
  };

  const { default: pg } = await import('pg');
  const blob = await import('@vercel/blob');
  const db = new pg.Client({ connectionString: env('DATABASE_URL') });
  await db.connect();
  try {
    if (mode === '--apply') await apply(db, blob, env('PRIVATE_BLOB_READ_WRITE_TOKEN'), log, save, limit);
    else if (mode === '--rollback') await rollback(db, log);
    else if (mode === '--delete-old') await deleteOld(db, blob, env('BLOB_READ_WRITE_TOKEN'), env('PRIVATE_BLOB_READ_WRITE_TOKEN'), log, save);
    else await countOnly(db, blob, process.env.BLOB_READ_WRITE_TOKEN?.trim());
  } finally {
    await db.end();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
