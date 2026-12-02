#!/usr/bin/env bash
# Owner setup for the Upoch seatbelt demo. Run by the owner's operator (see README, "Who ran what").
#
# Every `upoch` command below is an owner-only command that refuses to run outside a real terminal; owner/owner.py
# runs it in a pseudo-terminal and answers its prompts. Secrets (the Filebase token) come from the environment
# and are never echoed. Nothing here is run by the agent under guard.
#
#   export FILEBASE_TOKEN=...                 # IPFS RPC API token (console.filebase.com → Access Keys)
#   owner/setup.sh init                       # keys + settings in ~/.upoch            (no chain activity)
#   owner/setup.sh register [fund_eth]        # register the workflow, fund the executor (default 0.0015 ETH)
#   owner/setup.sh rules <plumber> <native|token> <per_payment> <per_day>   # Risk Check: recipient + limits + types
#   owner/setup.sh handover <wallet>          # offer ownership to <wallet>; then accept, then finish
set -euo pipefail
cd "$(dirname "$0")/.."

NODE="${UPOCH_NODE:-/home/user/.local/node/bin/node}"
[ -x "$NODE" ] || NODE="$(command -v node)"
CLI="node_modules/@upoch/guard/dist/cli.js"
DRIVE="python3 owner/owner.py"

cmd="${1:-}"; shift || true
case "$cmd" in
  init)
    # Prompts: Network ("Type 1-2: ", 1 = mainnet), agent name, storage ("Choose 1-3 [1]: ", 1 = Filebase/IPFS), token (hidden).
    $DRIVE "Type 1-2: "::1 "Agent name \\(public, on-chain\\) \\[My agent\\]: "::"${AGENT_NAME:-Acme Payouts}" \
           "Choose 1-3 \\[1\\]: "::1 "token \\(hidden\\): "::env:FILEBASE_TOKEN \
           -- "$NODE" "$CLI" init
    ;;
  register)
    $DRIVE 'Type "yes" to send: '::yes -- "$NODE" "$CLI" register --fund "${1:-0.0015}"
    ;;
  rules)
    plumber="${1:?approved recipient}"; tok="${2:?native or token address}"; per="${3:-10}"; day="${4:-20}"
    for r in "allow $plumber" "limit $tok $per $day" "types transfer"; do
      # shellcheck disable=SC2086
      $DRIVE 'Type "yes" to save these rules: '::yes -- "$NODE" "$CLI" rules $r
    done
    "$NODE" "$CLI" status
    ;;
  handover)
    wallet="${1:?wallet address}"
    # 1. owner offers ownership; the CLI then waits for the acceptance — we interrupt it and accept on-chain ourselves
    #    (src/handover-accept.ts, from the wallet's key), then 2. run `upoch handover` again to sweep + delete the key.
    $DRIVE 'Type "yes" to send the offer: '::yes "Waiting for the acceptance"::CTRL-C -- "$NODE" "$CLI" handover "$wallet" || true
    PATH="$(dirname "$NODE"):$PATH" npm run -s handover-accept
    $DRIVE -- "$NODE" "$CLI" handover
    ;;
  *)
    sed -n '2,15p' "$0"; exit 1
    ;;
esac
