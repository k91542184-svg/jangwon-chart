#!/usr/bin/env bash
# data/ 폴더의 변경을 저장소에 올림. 그 사이 다른 변경(관심 종목 연동 등)이 먼저 올라갔으면 합쳐서 다시 올림.
set -e
git config user.name "chart-data-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add data
if git diff --cached --quiet; then echo "새 데이터 없음"; exit 0; fi
git commit -q -m "$1"
for i in 1 2 3 4 5; do
  # data/ 가 겹치면 방금 받은 새 데이터를 씀 (rebase 에서는 theirs = 지금 커밋)
  git pull -q --rebase -X theirs origin main && git push -q origin HEAD:main && exit 0
  git rebase --abort 2>/dev/null || true
  sleep $((i * 4))
done
echo "저장 실패"; exit 1
