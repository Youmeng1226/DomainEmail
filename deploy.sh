#!/usr/bin/env bash
# Pull the latest code from GitHub and redeploy. Run on the server in /opt/moemail.
set -euo pipefail
cd "$(dirname "$0")"

git pull --ff-only
docker compose build
docker compose up -d

for _ in $(seq 1 30); do
  status=$(docker inspect -f '{{.State.Health.Status}}' moemail 2>/dev/null || echo unknown)
  [ "$status" = healthy ] && { echo "moemail is healthy ($(git log --oneline -1))"; exit 0; }
  sleep 2
done
echo "moemail did not become healthy; check: docker compose logs --tail 50 moemail" >&2
exit 1
