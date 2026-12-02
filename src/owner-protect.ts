/**
 * Owner actions after the handover, signed by the owner wallet (the wallet that accepted ownership):
 * add a guardian and set the guardian threshold to 1, so a recovery can be approved without the owner
 * ("A guardian can approve recovery" on the verified page). Reads the current policy from the chain and
 * changes only the threshold.
 *
 *   OWNER_KEY=0x… GUARDIAN=0x… npm run owner-protect
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN_ID, EXPLORER, RPC_URL } from "./config.js";

const LEDGER = "0x6179d9123c3c1f9e82f948101a4350cb55aa8c27";
const LEDGER_ABI = JSON.parse(readFileSync(new URL("./ledger-abi.json", import.meta.url), "utf8")) as Abi;
type Policy = { guardianThreshold: number; ownerApprovalRequired: boolean; ownerFallbackDelay: number; timelock: number; approvalWindow: number; executionWindow: number };
type Workflow = { owner: `0x${string}`; pendingOwner: `0x${string}`; status: number; policy: Policy; checkpointCount: bigint; headSequence: bigint };

const chain = defineChain({ id: CHAIN_ID, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC_URL] } } });

async function main(): Promise<void> {
  const key = process.env.OWNER_KEY;
  const guardian = (process.env.GUARDIAN ?? "").toLowerCase();
  if (!key) throw new Error("OWNER_KEY is required (the wallet that owns the workflow; never printed)");
  if (!/^0x[0-9a-f]{40}$/.test(guardian)) throw new Error("GUARDIAN=<address> is required");
  const config = JSON.parse(readFileSync(path.join(process.env.UPOCH_HOME ?? path.join(homedir(), ".upoch"), "config.json"), "utf8")) as { workflowId?: string | number };
  const workflowId = BigInt(config.workflowId ?? 21);

  const account = privateKeyToAccount(key.startsWith("0x") ? (key as `0x${string}`) : (`0x${key}` as `0x${string}`));
  const pub = createPublicClient({ chain, transport: http(RPC_URL) });
  const wallet = createWalletClient({ account, chain, transport: http(RPC_URL) });

  const w = (await pub.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getWorkflow", args: [workflowId] })) as Workflow;
  const guardians = (await pub.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getGuardians", args: [workflowId] })) as `0x${string}`[];
  console.log(`workflow #${workflowId}: owner ${w.owner}, guardians [${guardians.join(", ")}], policy ${JSON.stringify(w.policy)}`);
  if (w.owner.toLowerCase() !== account.address.toLowerCase()) throw new Error(`${account.address} is not the owner`);

  const txs: string[] = [];
  if (!guardians.some((g) => g.toLowerCase() === guardian)) {
    const estimate = await pub.estimateContractGas({ account: account.address, address: LEDGER, abi: LEDGER_ABI, functionName: "addGuardian", args: [workflowId, guardian] });
    const hash = await wallet.writeContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "addGuardian", args: [workflowId, guardian], gas: (estimate * 120n) / 100n });
    const r = await pub.waitForTransactionReceipt({ hash });
    console.log(`addGuardian(${guardian}) ${hash} status ${r.status} gas ${r.gasUsed} — ${EXPLORER}/tx/${hash}`);
    txs.push(hash);
  } else console.log("guardian already present");

  if (Number(w.policy.guardianThreshold) < 1) {
    const policy: Policy = { ...w.policy, guardianThreshold: 1, ownerFallbackDelay: Number(w.policy.ownerFallbackDelay), timelock: Number(w.policy.timelock), approvalWindow: Number(w.policy.approvalWindow), executionWindow: Number(w.policy.executionWindow) };
    const estimate = await pub.estimateContractGas({ account: account.address, address: LEDGER, abi: LEDGER_ABI, functionName: "setPolicy", args: [workflowId, policy] });
    const hash = await wallet.writeContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "setPolicy", args: [workflowId, policy], gas: (estimate * 120n) / 100n });
    const r = await pub.waitForTransactionReceipt({ hash });
    console.log(`setPolicy(guardianThreshold 1) ${hash} status ${r.status} gas ${r.gasUsed} — ${EXPLORER}/tx/${hash}`);
    txs.push(hash);
  } else console.log("guardian threshold already >= 1");

  const after = (await pub.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getWorkflow", args: [workflowId] })) as Workflow;
  const g2 = (await pub.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getGuardians", args: [workflowId] })) as `0x${string}`[];
  console.log(`now: guardians [${g2.join(", ")}], policy ${JSON.stringify(after.policy)}`);
  console.log(`txs: ${txs.join(",")}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : e);
  process.exit(1);
});
