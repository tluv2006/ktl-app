#!/bin/sh
# Started by the base image inside its X session. Forge keeps its settings and decks in $HOME/.forge.
export HOME=/config
if [ ! -f /forge/forge.sh ]; then
  echo "Forge is not installed in /forge yet. Run: docker compose run --rm forge-fetch"
  sleep 30
  exit 1
fi
cd /forge
exec sh ./forge.sh
