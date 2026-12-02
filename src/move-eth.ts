/**
 * Move ETH between keys we hold (operator tool, not part of the agent).
 *
 *   FROM_KEY=0x… npm run move-eth -- <to> <amount in ETH> [--send]
 *
 * Legacy pricing at the RPC's gas price so the cost is predictable; prints the hash, never the key.
 */
import { createPublicClient, createWalletClient, defineChain, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN_ID, EXPLORER, RPC_URL } from "./config.js";

async function main(): Promise<void> {
  const [to, amount] = [process.argv[2], process.argv[3]];
  const key = process.env.FROM_KEY;
  if (!to || !amount) throw new Error("usage: move-eth <to> <amount ETH> [--send]");
  if (!key) throw new Error("FROM_KEY is required (private key of the sending wallet; never printed)");
  const chain = defineChain({ id: CHAIN_ID, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC_URL] } } });
  const account = privateKeyToAccount(key.startsWith("0x") ? (key as `0x${string}`) : (`0x${key}` as `0x${string}`));
  const pub = createPublicClient({ chain, transport: http(RPC_URL) });
  const wallet = createWalletClient({ account, chain, transport: http(RPC_URL) });

  const value = parseEther(amount);
  // Legacy pricing at 2× the quoted gas price: the base fee can tick up between the read and the broadcast.
  const gasPrice = (await pub.getGasPrice()) * 2n;
  // Robinhood Chain is a rollup: the L1 data component is part of the gas limit, so a transfer is > 21000. Estimate, +20 %.
  const gas = ((await pub.estimateGas({ account: account.address, to: to as `0x${string}`, value })) * 120n) / 100n;
  const fee = gas * gasPrice;
  const balance = await pub.getBalance({ address: account.address });
  console.log(`from ${account.address}  balance ${balance} wei`);
  console.log(`to   ${to}  value ${value} wei  gas ${gas}  fee ≈ ${fee} wei (gasPrice ${gasPrice})`);
  if (balance < value + fee) throw new Error(`insufficient: need ${value + fee}, have ${balance}`);
  if (!process.argv.includes("--send")) return console.log("dry run — re-run with --send");
  const hash = await wallet.sendTransaction({ to: to as `0x${string}`, value, gasPrice, gas });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`sent ${hash} status ${r.status} gasUsed ${r.gasUsed} — ${EXPLORER}/tx/${hash}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : e);
  process.exit(1);
});
