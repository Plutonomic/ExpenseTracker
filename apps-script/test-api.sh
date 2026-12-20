#!/usr/bin/env bash
# Smoke-test the deployed Web App.  Usage:
#   EXP_URL="https://script.google.com/macros/s/…/exec" EXP_TOKEN="…" ./apps-script/test-api.sh
set -euo pipefail
: "${EXP_URL:?set EXP_URL}"; : "${EXP_TOKEN:?set EXP_TOKEN}"
ID="test-$(date +%s)"; NOW=$(($(date +%s)*1000))

echo "== ping";  curl -sL "$EXP_URL?op=ping&token=$EXP_TOKEN"; echo
echo "== pull (counts)"
curl -sL "$EXP_URL?op=pull&token=$EXP_TOKEN" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.ok,j.error||"",{expenses:j.expenses?.length,income:j.income?.length,categories:j.lists?.categories?.length})})'
post() { curl -sL -H 'Content-Type: application/json' -d "$1" "$EXP_URL" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.ok,j.error||"",JSON.stringify(j.results))})'; }
echo "== insert"; post "{\"token\":\"$EXP_TOKEN\",\"op\":\"push\",\"changes\":[{\"entity\":\"expense\",\"op\":\"upsert\",\"record\":{\"id\":\"$ID\",\"updatedAt\":$NOW,\"date\":\"2026-12-20\",\"description\":\"API test\",\"category\":\"Miscellaneous\",\"paymentMethod\":\"UPI\",\"amount\":1,\"account\":\"IOB\",\"notes\":\"delete me\"}}]}"
echo "== update"; post "{\"token\":\"$EXP_TOKEN\",\"op\":\"push\",\"changes\":[{\"entity\":\"expense\",\"op\":\"upsert\",\"record\":{\"id\":\"$ID\",\"updatedAt\":$((NOW+1)),\"date\":\"2026-12-20\",\"description\":\"API test (edited)\",\"category\":\"Miscellaneous\",\"paymentMethod\":\"UPI\",\"amount\":2,\"account\":\"IOB\",\"notes\":\"\"}}]}"
echo "== delete"; post "{\"token\":\"$EXP_TOKEN\",\"op\":\"push\",\"changes\":[{\"entity\":\"expense\",\"op\":\"delete\",\"id\":\"$ID\",\"updatedAt\":$((NOW+2))}]}"
echo "== bad token"; curl -sL "$EXP_URL?op=ping&token=nope"; echo
