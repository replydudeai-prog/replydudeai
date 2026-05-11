#!/bin/bash
set -e

# Load Rust and Solana paths
source "$HOME/.cargo/env" 2>/dev/null || true
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"

PROGRAM_NAME="replydude_payments"
PROGRAM_SO="target/deploy/${PROGRAM_NAME}.so"

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

VALIDATOR_PID=""

cleanup() {
  if [ -n "$VALIDATOR_PID" ]; then
    kill $VALIDATOR_PID 2>/dev/null || true
    wait $VALIDATOR_PID 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

usage() {
  echo "Usage: ./deploy.sh [localnet|devnet|mainnet]"
  echo ""
  echo "  localnet - Start local validator, deploy, and run tests"
  echo "  devnet   - Deploy to Solana devnet (free, for testing)"
  echo "  mainnet  - Deploy to Solana mainnet-beta (costs SOL)"
  exit 1
}

if [ -z "$1" ]; then
  usage
fi

CLUSTER="$1"

if [ "$CLUSTER" = "localnet" ]; then
  RPC_URL="http://localhost:8899"
  ANCHOR_CLUSTER="localnet"
elif [ "$CLUSTER" = "devnet" ]; then
  RPC_URL="https://api.devnet.solana.com"
  ANCHOR_CLUSTER="devnet"
elif [ "$CLUSTER" = "mainnet" ]; then
  RPC_URL="https://api.mainnet-beta.solana.com"
  ANCHOR_CLUSTER="mainnet"
else
  echo -e "${RED}Error: Unknown cluster '$CLUSTER'${NC}"
  usage
fi

echo -e "${GREEN}═══ ReplyDude Payments — Deploy to ${CLUSTER} ═══${NC}"
echo ""

# Check tools
command -v solana >/dev/null 2>&1 || { echo -e "${RED}solana CLI not found${NC}"; exit 1; }
command -v anchor >/dev/null 2>&1 || { echo -e "${RED}anchor CLI not found${NC}"; exit 1; }

# ── Localnet: start validator ──
if [ "$CLUSTER" = "localnet" ]; then
  echo -e "${YELLOW}Starting local validator...${NC}"

  # Kill any existing validator
  pkill -f "solana-test-validator" 2>/dev/null || true
  sleep 1

  solana-test-validator --reset --quiet --ledger /tmp/replydude-test-ledger &
  VALIDATOR_PID=$!

  # Wait for validator to be ready
  echo -n "Waiting for validator"
  for i in $(seq 1 30); do
    if solana cluster-version --url "$RPC_URL" >/dev/null 2>&1; then
      echo -e " ${GREEN}ready${NC}"
      break
    fi
    echo -n "."
    sleep 1
    if [ $i -eq 30 ]; then
      echo -e " ${RED}timeout${NC}"
      exit 1
    fi
  done

  solana config set --url "$RPC_URL" > /dev/null

  # Airdrop to wallet
  WALLET=$(solana address 2>/dev/null)
  echo -e "${YELLOW}Wallet:${NC}  $WALLET"
  solana airdrop 100 --url "$RPC_URL" > /dev/null 2>&1
  echo -e "${YELLOW}Balance:${NC} $(solana balance --url "$RPC_URL" 2>/dev/null)"

  # Build
  echo ""
  echo -e "${GREEN}Building...${NC}"
  anchor build 2>&1 | grep -E "Finished|error" || true

  PROGRAM_ID=$(anchor keys list | grep "$PROGRAM_NAME" | awk '{print $2}')
  echo -e "${YELLOW}Program ID:${NC} $PROGRAM_ID"

  # Deploy
  echo ""
  echo -e "${GREEN}Deploying to localnet...${NC}"
  anchor deploy --provider.cluster "$ANCHOR_CLUSTER" 2>&1 | grep -v "^$"

  # Initialize contract with deterministic mock USDT (must happen before tests pollute state)
  echo ""
  echo -e "${GREEN}Initializing contract with mock USDT...${NC}"
  ANCHOR_PROVIDER_URL=http://localhost:8899 ANCHOR_WALLET=~/.config/solana/id.json npx tsx scripts/init-local.ts 2>&1

  echo ""
  echo -e "${GREEN}═══ Local validator running ═══${NC}"
  echo ""
  echo -e "  RPC: ${YELLOW}http://localhost:8899${NC}"
  echo -e "  WS:  ${YELLOW}ws://localhost:8900${NC}"
  echo ""
  echo -e "  Run backend:  ${YELLOW}SOLANA_RPC_URL=http://localhost:8899 SOLANA_WS_URL=ws://localhost:8900 npm run server:dev${NC}"
  echo -e "  Run landing:  ${YELLOW}npm run landing:dev${NC}"
  echo ""
  echo -e "  Press Ctrl+C to stop validator"

  # Keep validator alive — Ctrl+C exits cleanly
  echo ""
  KEEP_PID=$VALIDATOR_PID
  VALIDATOR_PID="" # Prevent cleanup trap from double-killing
  trap "echo -e '\n${YELLOW}Stopping validator...${NC}'; kill $KEEP_PID 2>/dev/null; exit 0" INT TERM
  wait $KEEP_PID 2>/dev/null
  exit 0
fi

# ── Devnet / Mainnet ──
solana config set --url "$RPC_URL" > /dev/null
echo -e "${YELLOW}Cluster:${NC} $CLUSTER ($RPC_URL)"

WALLET=$(solana address 2>/dev/null)
if [ -z "$WALLET" ]; then
  echo -e "${RED}No wallet found. Run: solana-keygen new${NC}"
  exit 1
fi
echo -e "${YELLOW}Wallet:${NC}  $WALLET"

BALANCE=$(solana balance --lamports 2>/dev/null | awk '{print $1}')
BALANCE_SOL=$(node -e "console.log(($BALANCE / 1e9).toFixed(4))" 2>/dev/null || echo "?")
echo -e "${YELLOW}Balance:${NC} ${BALANCE_SOL} SOL"

if [ "$CLUSTER" = "devnet" ]; then
  if [ "$BALANCE" -lt 3000000000 ] 2>/dev/null; then
    echo -e "${YELLOW}Low balance — requesting airdrop...${NC}"
    solana airdrop 2 || echo -e "${RED}Airdrop failed. Get SOL from https://faucet.solana.com${NC}"
    BALANCE_SOL=$(node -e "console.log(($(solana balance --lamports 2>/dev/null | awk '{print $1}') / 1e9).toFixed(4))" 2>/dev/null || echo "?")
    echo -e "${YELLOW}Balance:${NC} ${BALANCE_SOL} SOL"
  fi
fi

if [ "$CLUSTER" = "mainnet" ]; then
  if [ "$BALANCE" -lt 2000000000 ] 2>/dev/null; then
    echo -e "${RED}Insufficient balance. Need ~2 SOL. Current: ${BALANCE_SOL} SOL${NC}"
    exit 1
  fi
  echo ""
  echo -e "${RED}⚠ WARNING: Deploying to MAINNET. This costs real SOL.${NC}"
  read -p "Continue? (yes/no): " CONFIRM
  if [ "$CONFIRM" != "yes" ]; then
    echo "Aborted."
    exit 0
  fi
fi

echo ""
echo -e "${GREEN}Building...${NC}"
anchor build 2>&1 | grep -E "Finished|error" || true

PROGRAM_ID=$(anchor keys list | grep "$PROGRAM_NAME" | awk '{print $2}')
echo -e "${YELLOW}Program ID:${NC} $PROGRAM_ID"
echo -e "${YELLOW}Binary:${NC}     $PROGRAM_SO ($(du -h "$PROGRAM_SO" | awk '{print $1}'))"

echo ""
echo -e "${GREEN}Deploying to ${CLUSTER}...${NC}"
anchor deploy --provider.cluster "$ANCHOR_CLUSTER"

echo ""
echo -e "${GREEN}═══ Deployed successfully ═══${NC}"
echo ""
echo -e "${YELLOW}Program ID:${NC}  $PROGRAM_ID"
echo -e "${YELLOW}Cluster:${NC}     $CLUSTER"
echo -e "${YELLOW}Explorer:${NC}    https://explorer.solana.com/address/${PROGRAM_ID}$([ "$CLUSTER" = "devnet" ] && echo "?cluster=devnet")"

if [ "$CLUSTER" = "mainnet" ]; then
  echo ""
  echo -e "${YELLOW}Initializing contract on mainnet...${NC}"
  ANCHOR_PROVIDER_URL="$RPC_URL" ANCHOR_WALLET=~/.config/solana/id.json npx tsx scripts/init-mainnet.ts 2>&1
fi
