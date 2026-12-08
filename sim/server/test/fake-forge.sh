#!/bin/sh
# Stand-in for Forge's "sim" mode output, used by the tests.
echo "Simulation mode"
n=1; games=1
while [ $# -gt 0 ]; do case "$1" in -n) games=$2; shift;; esac; shift; done
while [ $n -le $games ]; do
  echo "Turn: Turn 1 (Ai(1)-Deck One)"
  echo "Land: Ai(1)-Deck One played Forest"
  echo "Turn: Turn 23 (Ai(2)-Deck Two)"
  echo "Game Outcome: Turn 12"
  if [ $((n % 3)) -eq 0 ]; then echo ""; echo "Game Result: Game $n ended in a Draw! Took 900 ms."
  else w=$(( (n % 2) + 1 )); echo ""; echo "Game Result: Game $n ended in 1500 ms. Ai($w)-Deck has won!"; echo ""; fi
  n=$((n+1))
done
