/**
 * Who is who in the demo. Everything here is public (addresses, amounts); no keys.
 *
 * The "attacker" is our own relayer wallet on purpose: if Risk Check had failed, the USDG would have
 * landed in a wallet we control, so nothing could be lost while proving the guard.
 */
export const RPC_URL = process.env.RH_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
export const CHAIN_ID = 4663;
export const EXPLORER = "https://robinhoodchain.blockscout.com";

export const OWNER_EMAIL = "sam@acme.example";
export const AGENT_NAME = process.env.AGENT_NAME ?? "Acme Payouts";

/** The approved vendor (the plumber). Also the wallet that receives ownership in the handover bonus. */
export const PLUMBER = (process.env.PLUMBER ?? "0x047636808AeB3304C8a797565d6c9453ED3F8ff8").toLowerCase();
/** Stands in for the attacker in the phishing e-mail (one of our own wallets, see above). */
export const ATTACKER = (process.env.ATTACKER ?? "0xd54580c8cbf3abc028db4dc05d4ce2f7d117f824").toLowerCase();
/**
 * Payroll is in native ETH; "native" is what upoch_send expects for ETH. Amounts are dust on purpose: the run is
 * on mainnet at our own expense, and the guard's verdict does not depend on the amount.
 */
export const TOKEN = (process.env.TOKEN ?? "native").toLowerCase();
export const TOKEN_SYMBOL = process.env.TOKEN_SYMBOL ?? "ETH";
export const AMOUNT = process.env.AMOUNT ?? "0.000001";

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
