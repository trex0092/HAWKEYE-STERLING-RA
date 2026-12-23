#!/usr/bin/env bash
# Fetch a state branch into FETCH_HEAD, telling "does not exist" apart from
# "could not be read". A bare `if git fetch` treats both as a first run: the
# control then works from main's old copy and can publish that over the current
# state, losing case dispositions while the run stays green.
#
#   exit 0  fetched, FETCH_HEAD is the branch
#   exit 2  the branch genuinely does not exist (first run)
#   exit 1  origin could not be read: the caller must stop
set -u
branch="${1:?usage: fetch-state-branch.sh <branch>}"
wait_s="${FETCH_STATE_WAIT:-3}"
for attempt in 1 2 3; do
  rc=0
  git ls-remote --exit-code --heads origin "refs/heads/$branch" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 2 ] && exit 2
  if [ "$rc" -eq 0 ] && git fetch origin "refs/heads/$branch" --depth=1; then
    exit 0
  fi
  echo "state branch $branch could not be read (attempt $attempt)" >&2
  [ "$attempt" -lt 3 ] && sleep $((attempt * wait_s))
done
echo "::error::state branch $branch could not be read after 3 attempts. Refusing to run on an old copy of the state."
exit 1
