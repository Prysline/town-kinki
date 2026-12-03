#!/usr/bin/env bash
set -euo pipefail
export GIT_AUTHOR_NAME="V78 isolated oracle" GIT_AUTHOR_EMAIL="v78@example.invalid"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
export GIT_AUTHOR_DATE="2026-12-03T00:00:00+08:00"
export GIT_COMMITTER_DATE="$GIT_AUTHOR_DATE"
base=c0e6539d3585ae61f30f41712142d8aa6fb8ba43
test "$(git rev-parse "$base^{tree}")" = "63daea34dcf68046c762994b6e95ac26fe680979"
test "$(git rev-parse "c8fa1bba5a14b4ffff4d9203b27cb5f890f01866^{tree}")" = "fdc1fa124729aa6a945caf91bffa109561808a96"
test "$(git rev-parse "d3d68089aa6f594df6d1cdb21a83bfff645d6ccb^{tree}")" = "0be07cfb616870375f0caeb98725a539195de8c0"
test "$(git rev-parse "9fee2fc2710a933add5cb2151fbf17995a2f2545^{tree}")" = "b97503b7b979256a062d5ead0899eb180c285fa1"
echo "V78_FORMAL $base $(git rev-parse "$base^{tree}")"
git --version
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
blocked=0
current="$base"
for pair in '156:c8fa1bba5a14b4ffff4d9203b27cb5f890f01866' '158:d3d68089aa6f594df6d1cdb21a83bfff645d6ccb' '153:9fee2fc2710a933add5cb2151fbf17995a2f2545'; do
  pr="${pair%%:*}"; sha="${pair#*:}"
  # Independent compatibility, even when the preceding cumulative stage is blocked.
  if git merge-tree --write-tree "$base" "$sha" > "$tmp/independent-$pr" 2>&1; then
    echo "V78_INDEPENDENT_CLEAN $pr $(head -n1 "$tmp/independent-$pr")"
  else
    rc=$?
    cat "$tmp/independent-$pr"
    test "$rc" = 1
    echo "V78_INDEPENDENT_CONFLICT $pr"
  fi
  if [ "$blocked" = 1 ]; then
    echo "V78_CUMULATIVE_NOT_RUN $pr preceding conflict"
    continue
  fi
  if git merge-tree --write-tree "$current" "$sha" > "$tmp/cumulative-$pr" 2>&1; then
    nexttree="$(head -n1 "$tmp/cumulative-$pr")"
    git cat-file -e "$nexttree^{tree}"
    next="$(printf 'V78 temporary synthetic merge #%s\n' "$pr" | git commit-tree "$nexttree" -p "$current" -p "$sha")"
    echo "V78_CUMULATIVE_CLEAN $pr before=$current candidate=$sha temporary=$next tree=$nexttree"
    current="$next"
  else
    rc=$?
    cat "$tmp/cumulative-$pr"
    test "$rc" = 1
    echo "V78_CUMULATIVE_CONFLICT $pr before=$current candidate=$sha"
    blocked=1
  fi
done
echo "V78_PREFLIGHT_COMPLETE blocked=$blocked human=false officialCandidate=false"
