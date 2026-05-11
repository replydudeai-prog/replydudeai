#!/bin/bash
source "$HOME/.cargo/env" 2>/dev/null || true
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"

RPC="http://localhost:8899"
TYPE="$1"
AMOUNT="$2"
ADDRESS="$3"

if [ -z "$TYPE" ] || [ -z "$AMOUNT" ] || [ -z "$ADDRESS" ]; then
  echo "Usage: ./fund.sh <sol|usdt> <amount> <address>"
  echo ""
  echo "  sol   - Airdrop SOL to address"
  echo "  usdt  - Create USDT account (if needed) and mint mock USDT"
  exit 1
fi

if [ "$TYPE" = "sol" ]; then
  solana airdrop "$AMOUNT" "$ADDRESS" --url "$RPC"

elif [ "$TYPE" = "usdt" ]; then
  cd "$(dirname "$0")/.." || exit 1
  node -e "
    const { Connection, PublicKey, Keypair, Transaction } = require('@solana/web3.js');
    const { createAssociatedTokenAccountInstruction, getAssociatedTokenAddress, mintTo } = require('@solana/spl-token');
    const { createHash } = require('crypto');
    const fs = require('fs');
    (async () => {
      const conn = new Connection('$RPC', 'confirmed');
      const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(require('os').homedir() + '/.config/solana/id.json', 'utf8'))));
      const usdtMint = Keypair.fromSeed(createHash('sha256').update('replydude-mock-usdt-mint').digest()).publicKey;
      const target = new PublicKey('$ADDRESS');
      const ata = await getAssociatedTokenAddress(usdtMint, target);
      if (!(await conn.getAccountInfo(ata))) {
        const tx = new Transaction().add(createAssociatedTokenAccountInstruction(admin.publicKey, ata, target, usdtMint));
        tx.feePayer = admin.publicKey;
        tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
        tx.sign(admin);
        await conn.sendRawTransaction(tx.serialize());
        await new Promise(r => setTimeout(r, 1000));
        console.log('Created USDT token account:', ata.toBase58());
      }
      const amount = Math.round(parseFloat('$AMOUNT') * 1e6);
      await mintTo(conn, admin, usdtMint, ata, admin.publicKey, amount);
      console.log('Minted $AMOUNT mock USDT to $ADDRESS');
    })().catch(e => { console.error(e.message); process.exit(1); });
  " 2>&1 | grep -v DEP0040

else
  echo "Unknown type: $TYPE (use sol or usdt)"
  exit 1
fi
