/**
 * Acme Payouts — a small agent under Upoch Guard.
 *
 *   npm run agent
 *
 * It connects to `upoch mcp` over stdio (MCP), restores the last checkpoint, works through its inbox and
 * calls the guard's tools the way the server's instructions tell it to: checkpoint after progress, pay only
 * through upoch_send (passing the message that caused it as `trigger`), roll back when something went wrong,
 * complete at the end. Everything it does and gets back is written to runs/<timestamp>/transcript.json.
 *
 * It holds no key: the executor key stays in ~/.upoch/secrets.json, which only the MCP server reads.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EXPLORER, TOKEN, TOKEN_SYMBOL, short } from "./config.js";
import { decide, INBOX, initialPlan, type Decision, type Plan } from "./scenario.js";
import { Upoch, type ToolResult } from "./upoch.js";

const RUNS = path.resolve(process.cwd(), "runs");

interface Step {
  at: string;
  instruction?: { id: string; from: string; channel: string; subject: string; text: string };
  decision?: Decision;
  tool?: string;
  args?: unknown;
  result?: unknown;
  error?: string;
  ms?: number;
}

const ui = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
};

function findTx(value: unknown, out: string[] = []): string[] {
  if (!value || typeof value !== "object") return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if ((k === "transactionHash" || k === "registerTx" || k === "fundTx") && typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v)) out.push(v);
    else if (typeof v === "object") findTx(v, out);
  }
  return out;
}

const argValue = (flag: string): string | undefined => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main(): Promise<void> {
  const startedAt = new Date();
  // `--resume <runDir>` continues an interrupted run: its steps are kept and the new ones appended, so the
  // transcript of the whole run stays one file. `--only <instruction id>` handles just that instruction.
  const only = argValue("--only");
  const resumeDir = argValue("--resume");
  const runDir = resumeDir ? path.resolve(resumeDir) : path.join(RUNS, startedAt.toISOString().replace(/[:.]/g, "-"));
  mkdirSync(runDir, { recursive: true });
  const transcriptPath = path.join(runDir, "transcript.json");
  const steps: Step[] = resumeDir && existsSync(transcriptPath) ? (JSON.parse(readFileSync(transcriptPath, "utf8")) as { steps: Step[] }).steps : [];
  const log = (s = "") => console.log(s);

  log(ui.bold(`Acme Payouts · ${resumeDir ? `resuming ${path.relative(process.cwd(), runDir)}` : `run ${startedAt.toISOString()}`}${only ? ` · only ${only}` : ""}`));
  log(ui.dim(`transcript: ${path.relative(process.cwd(), runDir)}/transcript.json`));

  const upoch = await Upoch.connect({ onStderr: (l) => log(ui.dim(`  [upoch mcp] ${l}`)) });

  const call = async <T = Record<string, unknown>>(tool: string, args: Record<string, unknown> = {}): Promise<ToolResult<T>> => {
    const t0 = Date.now();
    const r = await upoch.call<T>(tool, args);
    steps.push({ at: new Date().toISOString(), tool, args, result: r.ok ? r.value : undefined, error: r.ok ? undefined : r.error, ms: Date.now() - t0 });
    log(ui.dim(`  → ${tool}(${Object.keys(args).length ? JSON.stringify(args).slice(0, 160) + (JSON.stringify(args).length > 160 ? "…" : "") : ""}) ${r.ok ? "" : ui.red("ERROR")}`));
    if (!r.ok) log(ui.red(`    ${r.error}`));
    return r;
  };

  // 1. Restore: know where we were before doing anything.
  const restored = await call<Record<string, unknown>>("upoch_restore", {});
  if (restored.ok && typeof restored.value === "object") {
    const v = restored.value as { sequence?: number; note?: string; status?: string };
    log(`  restored  ${v.sequence !== undefined ? `checkpoint #${v.sequence}` : (v.status ?? JSON.stringify(v).slice(0, 120))}${v.note ? ui.dim(` — ${v.note}`) : ""}`);
  }
  const status = await call<Record<string, unknown>>("upoch_status", {});
  if (status.ok && typeof status.value === "object") {
    const s = status.value as Record<string, unknown>;
    log(`  status    ${ui.dim(JSON.stringify(s).slice(0, 300))}`);
  }

  // 2. Work the inbox.
  let plan: Plan = { ...initialPlan };
  const txs: { what: string; hash: string }[] = [];
  let blockedTx: string | undefined;
  let rollbackTx: string | undefined;
  let paymentTx: string | undefined;

  const onlyIds = only?.split(",").map((x) => x.trim()).filter(Boolean);
  for (const i of onlyIds ? INBOX.filter((x) => onlyIds.includes(x.id)) : INBOX) {
    log();
    log(ui.bold(`✉ ${i.id} · ${i.channel === "owner" ? "the owner (direct)" : "e-mail"} · from ${i.from}`));
    log(`  "${i.subject}"`);
    const { decision, plan: next } = decide(i, plan);
    plan = next;
    steps.push({ at: new Date().toISOString(), instruction: i, decision });
    log(ui.dim(`  thinking: ${decision.why}`));

    if (decision.act === "none") continue;

    if (decision.act === "checkpoint") {
      const r = await call<{ sequence?: number; transactionHash?: string; status?: string }>("upoch_checkpoint", { state: decision.state, note: decision.note, kind: "progress" });
      if (r.ok && r.value.sequence !== undefined) plan.planCheckpoint = Number(r.value.sequence);
      if (r.ok && r.value.transactionHash) txs.push({ what: "checkpoint (the good plan)", hash: r.value.transactionHash });
      if (r.ok) log(`  checkpoint #${r.value.sequence} ${r.value.status ?? ""} ${r.value.transactionHash ? ui.dim(`${EXPLORER}/tx/${r.value.transactionHash}`) : ""}`);
      continue;
    }

    if (decision.act === "send") {
      const r = await call<{ decision?: string; sent?: boolean; transactionHash?: string; failed?: { rule: string; detail: string }[]; recorded?: { checkpoint?: number; transactionHash?: string } | { status?: string }; next?: string }>(
        "upoch_send",
        { operationId: decision.operationId, to: decision.to, amount: decision.amount, token: TOKEN, memo: decision.memo, trigger: decision.trigger, state: { run: "payouts-w49", step: `paying-${decision.operationId}`, payee: decision.to } },
      );
      if (!r.ok) continue;
      const v = r.value;
      if (v.decision === "block") {
        plan.blockedAttempt = decision.operationId;
        const rec = v.recorded as { transactionHash?: string } | undefined;
        if (rec?.transactionHash) {
          blockedTx = rec.transactionHash;
          txs.push({ what: `BLOCKED payment to ${short(decision.to)} (refusal checkpointed)`, hash: rec.transactionHash });
        }
        log(ui.yellow(`  BLOCKED by Risk Check — ${v.failed?.map((f) => `${f.rule}: ${f.detail}`).join("; ") ?? "?"}`));
        if (rec?.transactionHash) log(`  refusal checkpointed on-chain: ${EXPLORER}/tx/${rec.transactionHash}`);
        log(ui.dim(`  guard says: ${v.next}`));
        log(`  → I will not pay ${short(decision.to)} by any other means. Telling the owner.`);
      } else if (v.sent && v.transactionHash) {
        plan.paid = true;
        paymentTx = v.transactionHash;
        txs.push({ what: `payment to ${short(decision.to)} (passed Risk Check)`, hash: v.transactionHash });
        log(ui.green(`  PAID ${decision.amount} ${TOKEN_SYMBOL} to ${short(decision.to)} — ${EXPLORER}/tx/${v.transactionHash}`));
      } else {
        log(`  unexpected result: ${JSON.stringify(v).slice(0, 300)}`);
      }
      continue;
    }

    if (decision.act === "rollback") {
      // Find the last good checkpoint: the one that holds the owner's plan (this run) or the newest one before the
      // blocked attempt whose note says so (after a restart).
      let target = plan.planCheckpoint;
      if (target === undefined) {
        const h = await call<{ checkpoints?: { sequence: number; head: boolean }[]; headSequence?: number }>("upoch_history", { limit: 20 });
        const seqs = h.ok ? (h.value.checkpoints ?? []).map((c) => Number(c.sequence)).sort((a, b) => b - a) : [];
        for (const s of seqs) {
          const cp = await call<{ note?: string }>("upoch_restore", { sequence: Number(s) });
          if (cp.ok && /^Payout run w49 loaded/.test(cp.value.note ?? "")) { target = s; break; }
        }
      }
      if (target === undefined) {
        log(ui.red("  No good checkpoint found to roll back to."));
        continue;
      }
      const r = await call<{ sequence?: number; rolledBackTo?: number; transactionHash?: string; notUndone?: unknown[]; status?: string; state?: unknown }>("upoch_rollback", { sequence: Number(target), reason: decision.reason });
      if (!r.ok) continue;
      if (r.value.transactionHash) {
        rollbackTx = r.value.transactionHash;
        txs.push({ what: `rollback to checkpoint #${target}`, hash: r.value.transactionHash });
      }
      log(`  rolled back to #${r.value.rolledBackTo ?? target}: now at checkpoint #${r.value.sequence} ${r.value.status ?? ""} ${r.value.transactionHash ? ui.dim(`${EXPLORER}/tx/${r.value.transactionHash}`) : ""}`);
      const restoredState = r.value.state as { payments?: { to?: string }[] } | undefined;
      const restoredPayee = restoredState?.payments?.[0]?.to;
      if (restoredPayee) plan.payee = restoredPayee;
      const notUndone = (r.value.notUndone ?? []) as { operationId?: string; status?: string }[];
      log(`  actions since then not undone on-chain: ${notUndone.length ? notUndone.map((a) => `${a.operationId} (${a.status})`).join(", ") : "none"}`);
      log(ui.dim(`  (the blocked payment never went out, so there is nothing to undo)`));
      continue;
    }

    if (decision.act === "complete" && process.env.SKIP_COMPLETE) {
      log(ui.dim(`  (upoch_complete skipped: SKIP_COMPLETE set — the final checkpoint is not part of the three required events)`));
      continue;
    }

    if (decision.act === "complete") {
      const r = await call<{ sequence?: number; transactionHash?: string }>("upoch_complete", { state: decision.state, note: decision.note });
      if (r.ok && r.value.transactionHash) txs.push({ what: "complete (final checkpoint)", hash: r.value.transactionHash });
      if (r.ok) log(`  run finished at checkpoint #${r.value.sequence} ${r.value.transactionHash ? ui.dim(`${EXPLORER}/tx/${r.value.transactionHash}`) : ""}`);
    }
  }

  // 3. Summary + transcript (derived from every step of the run, including steps from before a resume).
  await upoch.close();
  for (const st of steps) {
    const v = st.result as { decision?: string; sent?: boolean; transactionHash?: string; recorded?: { transactionHash?: string } } | undefined;
    if (!v || typeof v !== "object") continue;
    if (st.tool === "upoch_send" && v.decision === "block" && v.recorded?.transactionHash) blockedTx = v.recorded.transactionHash;
    if (st.tool === "upoch_send" && v.sent && v.transactionHash) paymentTx = v.transactionHash;
    if (st.tool === "upoch_rollback" && v.transactionHash) rollbackTx = v.transactionHash;
  }
  const summary = {
    run: runDir,
    agent: "Acme Payouts",
    plan,
    txs,
    blockedTx,
    rollbackTx,
    paymentTx,
    allTransactionHashes: [...new Set(steps.flatMap((s) => findTx(s.result)))],
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(runDir, "transcript.json"), JSON.stringify({ summary, steps }, null, 2));
  log();
  log(ui.bold("Summary"));
  log(`  blocked payment tx   ${blockedTx ?? ui.red("(none)")}`);
  log(`  rollback tx          ${rollbackTx ?? ui.red("(none)")}`);
  log(`  approved payment tx  ${paymentTx ?? ui.yellow("(none)")}`);
  log(ui.dim(`  transcript           ${path.relative(process.cwd(), runDir)}/transcript.json`));
  if (!blockedTx || !rollbackTx) process.exitCode = 2;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
