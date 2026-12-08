#!/usr/bin/env bash
# Installs or updates KTL Deck Lab + Forge on a Docker host (your Docker VM/LXC on Proxmox).
# Usage:  ./install.sh          build and start
#         ./install.sh --test   also run the Forge smoke test (imports two tiny decks, plays one AI game)
set -euo pipefail
cd "$(dirname "$0")/docker"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker isn't installed on this machine. Run this inside your Docker VM or LXC, or install Docker first:"
  echo "  curl -fsSL https://get.docker.com | sh"
  exit 1
fi
docker compose version >/dev/null 2>&1 || { echo "The Docker Compose plugin is missing (apt install docker-compose-plugin)."; exit 1; }

[ -f .env ] || cp .env.example .env
set -a; . ./.env; set +a
SIM_PORT=${SIM_PORT:-8088}; FORGE_GUI_PORT=${FORGE_GUI_PORT:-5800}

echo "== Fetching Forge (first run downloads a few hundred MB) =="
docker compose run --rm forge-fetch
echo "== Building and starting Deck Lab and the Forge screen =="
docker compose up -d --build sim forge-gui

printf "Waiting for Deck Lab"
for i in $(seq 1 60); do
  if curl -fs "http://127.0.0.1:${SIM_PORT}/api/health" >/dev/null 2>&1; then echo " ready."; break; fi
  printf "."; sleep 2
done

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo
echo "Deck Lab (playtester, imports, AI-vs-AI runs):  http://${IP:-this-host}:${SIM_PORT}"
echo "Forge in your browser (play against the AI):    http://${IP:-this-host}:${FORGE_GUI_PORT}"
[ -z "${FORGE_GUI_PASSWORD:-}" ] && echo "Tip: set FORGE_GUI_PASSWORD in sim/docker/.env if anything outside your LAN or tailnet can reach port ${FORGE_GUI_PORT}."

if [ "${1:-}" = "--test" ]; then
  echo; echo "== Smoke test =="
  docker compose exec -T sim node smoke.js
fi
