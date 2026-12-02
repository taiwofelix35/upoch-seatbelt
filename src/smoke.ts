/** Read-only smoke test of the MCP wiring: connect to `upoch mcp`, call the read-only tools, disconnect. */
import { Upoch } from "./upoch.js";
const u = await Upoch.connect({ onStderr: (l) => console.error(`[mcp stderr] ${l}`) });
for (const [name, args] of [["upoch_status", {}], ["upoch_history", { limit: 5 }], ["upoch_restore", {}]] as const) {
  const r = await u.call(name, args);
  console.log(`--- ${name}: ${r.ok ? "ok" : "ERROR " + r.error}`);
  if (r.ok) console.log(JSON.stringify(r.value).slice(0, 600));
}
await u.close();
