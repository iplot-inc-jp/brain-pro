/**
 * 利用者の Mac にあるファイルの読み書き。
 *
 * MCP サーバーは利用者の手元で動くので、ファイルはパスで受け取り、保存先もパスで受け取る。
 * - 隠しファイル・隠しフォルダ（.env、.ssh など）は、鍵や設定が入っていることが多いので読み書きしない。
 * - すでにあるファイルは上書きしない。
 */

import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, normalize } from 'node:path';

const MIME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  json: 'application/json',
  xml: 'application/xml',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};

/** 上限をわずかに超えたときも「4.0MB。上限は 4MB」にならないよう切り上げる。 */
const megabytes = (bytes) => `${Math.ceil((bytes / 1024 / 1024) * 10) / 10}MB`;

function absolute(path) {
  const full = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  if (!isAbsolute(full)) throw new Error(`ファイルの場所は / か ~/ から始めて指定してください: ${path}`);
  return normalize(full);
}

function rejectHidden(path) {
  if (path.split('/').some((part) => part.startsWith('.'))) {
    throw new Error(`隠しファイルや隠しフォルダ（. で始まる名前）は扱えません: ${path}`);
  }
}

/** 送れるファイルかを確かめる（中身は読まない）。maxMb と extensions（小文字、. なし）はバックエンドの受け入れ条件に合わせる。 */
export async function checkLocalFile(path, { maxMb, extensions }) {
  const asked = absolute(path);
  rejectHidden(asked);
  let real;
  let info;
  try {
    real = await realpath(asked);
    info = await stat(real);
  } catch (error) {
    throw new Error(
      error.code === 'ENOENT' ? `ファイルが見つかりません: ${path}` : `ファイルを読めません（${error.code}）: ${path}`,
    );
  }
  rejectHidden(real);
  if (!info.isFile()) throw new Error(`フォルダは送れません。ファイルを指定してください: ${path}`);
  if (info.size === 0) throw new Error(`中身が空のファイルです: ${path}`);
  if (info.size > maxMb * 1024 * 1024) {
    throw new Error(`ファイルが大きすぎます（${megabytes(info.size)}）。送れるのは ${maxMb}MB までです: ${path}`);
  }
  const extension = extname(asked).slice(1).toLowerCase();
  if (extensions && !extensions.includes(extension)) {
    throw new Error(`この種類のファイルは送れません。使えるのは ${extensions.join(' / ')} です: ${path}`);
  }
  return {
    real,
    size: info.size,
    filename: basename(asked).normalize('NFC'), // mac の「が」などは2文字に分かれているので1文字に直す
    mimeType: MIME_TYPES[extension] ?? 'application/octet-stream',
  };
}

/** 確かめてから中身を読む。 */
export async function readLocalFile(path, limits) {
  const { real, size: _size, ...file } = await checkLocalFile(path, limits);
  const bytes = await readFile(real).catch((error) => {
    throw new Error(`ファイルを読めません（${error.code}）: ${path}`);
  });
  return { ...file, bytes };
}

/** multipart の1ファイル分を足す。 */
export function appendFile(form, field, { bytes, mimeType, filename }) {
  form.append(field, new Blob([bytes], { type: mimeType }), filename);
  return form;
}

/** 手元に保存する。savePath がフォルダなら、サーバーが返した名前で入れる。 */
export async function saveLocalFile(savePath, bytes, serverName) {
  let target = absolute(savePath);
  if (await stat(target).then((info) => info.isDirectory(), () => false)) {
    const name = basename((serverName ?? '').replace(/[\\\0]/g, '/'));
    if (!name || name.startsWith('.')) {
      throw new Error('ファイル名が分からないので、savePath にファイル名まで書いてください');
    }
    target = join(target, name);
  }
  rejectHidden(target);
  let folder;
  try {
    folder = await realpath(dirname(target));
  } catch {
    throw new Error(`保存先のフォルダがありません: ${dirname(target)}`);
  }
  rejectHidden(folder);
  try {
    await writeFile(target, bytes, { flag: 'wx' });
  } catch (error) {
    throw new Error(
      error.code === 'EEXIST'
        ? `すでに同じ名前のファイルがあります。上書きはしないので、別の名前を指定してください: ${target}`
        : `保存できません（${error.code}）: ${target}`,
    );
  }
  return { path: target, size: bytes.length };
}
