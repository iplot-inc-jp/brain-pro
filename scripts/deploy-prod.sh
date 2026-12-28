#!/usr/bin/env bash
# brain-pro を本番に出す。最新の main を取り込んでいないとき・未コミットの変更があるときは、出さずに止める。
#
#   scripts/deploy-prod.sh --check     出せる状態かだけを確かめる
#   scripts/deploy-prod.sh             API → 画面の順に出す（api / web を付けると片方だけ）
#
# 2026-12-28 から、添付・画像は非公開の保管庫にあり、DB には `private-file:<置き場所>` で入っている。
# それより前のコードを本番に出すと、画像と添付がすべて開けなくなる。
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

target="${1:-all}"
case "$target" in all | api | web | --check) ;; *) echo "使い方: scripts/deploy-prod.sh [--check | api | web]" >&2; exit 2 ;; esac

git fetch -q origin main
if ! git merge-base --is-ancestor origin/main HEAD; then
  echo "止めました: 最新の main を取り込んでいません（$(git rev-list --count HEAD..origin/main) コミット遅れ）。git merge origin/main のあとにやり直してください" >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "止めました: コミットしていない変更があります" >&2
  git status --short >&2
  exit 1
fi
echo "確認しました: $(git log --oneline -1)"
[ "$target" = "--check" ] && exit 0

deploy() {
  if [ ! -f "$1/.vercel/project.json" ]; then
    echo "止めました: $1 が Vercel につながっていません（cd $1 && vercel link）" >&2
    exit 1
  fi
  (cd "$1" && vercel deploy --prod --yes)
}
# 画面は API の新しい口を使うので、API を先に出す
if [ "$target" != "web" ]; then deploy backend; fi
if [ "$target" != "api" ]; then deploy frontend; fi
