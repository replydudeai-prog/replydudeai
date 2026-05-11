/**
 * Solana contract addresses — shared between landing page, backend, and Electron app.
 *
 * Usage:
 *   import { getPaymentConfig } from './config'
 *   const config = getPaymentConfig()  // auto-detects from VITE_SOLANA_ENV or SOLANA_ENV
 */

export const CONFIGS = {
  // Local/devnet — mock USDT, local validator or devnet
  dev: {
    programId: "FsS7Rn814FJtAuhf5VAJkfYj6NUWAZ6uPAZcgBN6uriN",
    usdtMint: "7YbGpotTfyBSKMrWCAvEUikF8Pzfod63TmyGf6FRKUp8", // Deterministic mock USDT
    rpcUrl: "http://localhost:8899",
    wsUrl: "ws://localhost:8900",
  },
  // Mainnet — real USDT, production
  prod: {
    programId: "FsS7Rn814FJtAuhf5VAJkfYj6NUWAZ6uPAZcgBN6uriN", // Same keypair = same address
    usdtMint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // Real USDT on Solana
    rpcUrl: "https://api.mainnet-beta.solana.com",
    wsUrl: "wss://api.mainnet-beta.solana.com",
  },
} as const;

export type PaymentConfig = typeof CONFIGS.prod;

export function getPaymentConfig(): PaymentConfig {
  // Check various env vars for environment detection
  const env =
    (typeof process !== "undefined" && process.env?.SOLANA_ENV) ||
    (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_SOLANA_ENV) ||
    "prod"; // default to prod for safety

  return CONFIGS[env as keyof typeof CONFIGS] ?? CONFIGS.prod;
}
