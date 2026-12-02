/**
 * Bonus step of the handover: the wallet that is about to own the workflow accepts ownership on-chain.
 *
 *   OWNER_TO_BE_KEY=0x… npm run handover-accept
 *
 * `upoch handover <wallet>` (run by the owner) offers ownership; this sends the one call the Owner web page
 * would make — acceptOwnership(workflowId) — from the wallet itself. The key is read from the environment and
 * never printed. Afterwards `upoch handover` (owner) sees the new owner, sweeps the old key's leftover ETH to
 * the executor and deletes the old owner key from secrets.json.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN_ID, EXPLORER, RPC_URL } from "./config.js";

const LEDGER = "0x6179d9123c3c1f9e82f948101a4350cb55aa8c27";
type Workflow = { owner: `0x${string}`; pendingOwner: `0x${string}`; status: number; policy: unknown; checkpointCount: bigint; headSequence: bigint; headHash: `0x${string}`; activeProposalId: bigint; metadataURI: string };
const LEDGER_ABI = JSON.parse(readFileSync(new URL("./ledger-abi.json", import.meta.url), "utf8")) as Abi; // full ABI from the block explorer

const chain = defineChain({
  id: CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

async function main(): Promise<void> {
  const key = process.env.OWNER_TO_BE_KEY;
  if (!key) throw new Error("OWNER_TO_BE_KEY (the wallet that will own the workflow) is required");
  const config = JSON.parse(readFileSync(path.join(process.env.UPOCH_HOME ?? path.join(homedir(), ".upoch"), "config.json"), "utf8")) as { workflowId?: string | number };
  if (!config.workflowId) throw new Error("No workflowId in ~/.upoch/config.json — run `upoch register` first");
  const workflowId = BigInt(config.workflowId);

  const account = privateKeyToAccount(key.startsWith("0x") ? (key as `0x${string}`) : (`0x${key}` as `0x${string}`));
  const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
  const wallet = createWalletClient({ account, chain, transport: http(RPC_URL) });

  const before = (await publicClient.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getWorkflow", args: [workflowId] })) as Workflow;
  console.log(`workflow #${workflowId}: owner ${before.owner}, pendingOwner ${before.pendingOwner}`);
  if (before.pendingOwner.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error(`Ownership is not offered to ${account.address}: pendingOwner is ${before.pendingOwner}. Run \`upoch handover ${account.address}\` first.`);
  }
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`accepting from ${account.address} (balance ${balance} wei)`);
  // Estimated +20 %: the L1 data component of this rollup is part of the gas limit.
  const estimate = await publicClient.estimateContractGas({ account: account.address, address: LEDGER, abi: LEDGER_ABI, functionName: "acceptOwnership", args: [workflowId] });
  const hash = await wallet.writeContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "acceptOwnership", args: [workflowId], gas: (estimate * 120n) / 100n });
  console.log(`sent ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  console.log(`status ${receipt.status} in block ${receipt.blockNumber}, gas ${receipt.gasUsed} — ${EXPLORER}/tx/${hash}`);
  const after = (await publicClient.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getWorkflow", args: [workflowId] })) as Workflow;
  console.log(`workflow #${workflowId}: owner ${after.owner}, pendingOwner ${after.pendingOwner}`);
  if (after.owner.toLowerCase() !== account.address.toLowerCase()) throw new Error("owner did not change");
  console.log("ownership accepted. Now run `upoch handover` again so the old owner key is swept and deleted.");
}

main().catch((e) => {
  console.error(e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : e);
  process.exit(1);
});
