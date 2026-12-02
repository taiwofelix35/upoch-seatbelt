/**
 * Read-only evidence for the write-up: workflow state from the chain, the owner's Risk Check rules from
 * ~/.upoch/config.json (public: recipients, limits, types), and the balances of the keys involved.
 * Prints no key.
 *
 *   npm run status [-- --json]
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createPublicClient, defineChain, http, formatEther, type Abi } from "viem";
import { CHAIN_ID, RPC_URL } from "./config.js";

const LEDGER = "0x6179d9123c3c1f9e82f948101a4350cb55aa8c27";
type Workflow = { owner: `0x${string}`; pendingOwner: `0x${string}`; status: number; policy: unknown; checkpointCount: bigint; headSequence: bigint; headHash: `0x${string}`; activeProposalId: bigint; metadataURI: string };
const LEDGER_ABI = JSON.parse(readFileSync(new URL("./ledger-abi.json", import.meta.url), "utf8")) as Abi; // full ABI from the block explorer

const chain = defineChain({ id: CHAIN_ID, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC_URL] } } });

async function main(): Promise<void> {
  const json = process.argv.includes("--json");
  const home = process.env.UPOCH_HOME ?? path.join(homedir(), ".upoch");
  const config = JSON.parse(readFileSync(path.join(home, "config.json"), "utf8")) as Record<string, unknown>;
  const secrets = JSON.parse(readFileSync(path.join(home, "secrets.json"), "utf8")) as Record<string, unknown>;
  const pub = createPublicClient({ chain, transport: http(RPC_URL) });

  const out: Record<string, unknown> = {
    config: { network: config.network, agentName: config.agentName, agentId: config.agentId, workflowId: config.workflowId, storage: config.storage, maxCheckpointsPerDay: config.maxCheckpointsPerDay, owner: config.owner, pendingOwner: config.pendingOwner },
    riskCheck: config.riskCheck ?? null,
    secretsPresent: { ownerKey: Boolean(secrets.ownerKey), executorKey: Boolean(secrets.executorKey), checkpointKey: Boolean(secrets.checkpointKey), ipfsAuthorization: Boolean(secrets.ipfsAuthorization) },
  };

  if (config.workflowId !== undefined) {
    const id = BigInt(config.workflowId as string | number);
    const [w, executors, rollbacks] = await Promise.all([
      pub.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getWorkflow", args: [id] }) as Promise<Workflow>,
      pub.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "getExecutors", args: [id] }) as Promise<`0x${string}`[]>,
      pub.readContract({ address: LEDGER, abi: LEDGER_ABI, functionName: "rollbackCount", args: [id] }) as Promise<bigint>,
    ]);
    const addresses = { owner: w.owner, pendingOwner: w.pendingOwner, executor: executors[0] };
    const balances: Record<string, string> = {};
    for (const [k, a] of Object.entries(addresses)) if (a && a !== "0x0000000000000000000000000000000000000000") balances[k] = formatEther(await pub.getBalance({ address: a }));
    Object.assign(out, {
      chain: { chainId: CHAIN_ID, ledger: LEDGER, workflowId: id.toString(), owner: w.owner, pendingOwner: w.pendingOwner, status: w.status, checkpointCount: w.checkpointCount, headSequence: w.headSequence, policy: w.policy, executors, rollbacks: rollbacks.toString(), verifiedPage: `https://upoch.tech/verified/${id}`, agentPage: `https://upoch.tech/app/agents/${id}`, ownerPage: `https://upoch.tech/app/agents/${id}/owner` },
      balancesEth: balances,
    });
  }

  console.log(json ? JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) : render(out));
}

function render(o: Record<string, unknown>): string {
  const lines: string[] = [];
  const push = (k: string, v: unknown) => lines.push(`  ${k.padEnd(16)} ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  lines.push("Upoch workflow (read from the chain)");
  for (const [k, v] of Object.entries(o.chain ?? {})) if (k !== "policy") push(k, v);
  lines.push("Keys present in ~/.upoch/secrets.json (never printed)");
  for (const [k, v] of Object.entries(o.secretsPresent as object)) push(k, v);
  lines.push("Risk Check rules (~/.upoch/config.json)");
  for (const [k, v] of Object.entries((o.riskCheck ?? {}) as object)) push(k, v);
  lines.push("Balances (ETH)");
  for (const [k, v] of Object.entries(o.balancesEth as object)) push(k, v);
  return lines.join("\n");
}

main().catch((e) => {
  console.error(e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : e);
  process.exit(1);
});
