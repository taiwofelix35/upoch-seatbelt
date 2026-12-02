/**
 * A thin MCP client for `upoch mcp` (stdio). The agent talks to Upoch Guard only through these tool
 * calls: it holds no key, cannot reach ~/.upoch and has no tool that changes the owner's rules.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const UPOCH_CLI = path.resolve(here, "../node_modules/@upoch/guard/dist/cli.js");

/** @upoch/guard needs Node 24; pick it up from UPOCH_NODE, the sandbox's copy, or whatever runs this. */
export const NODE_BIN =
  process.env.UPOCH_NODE ?? (existsSync("/home/user/.local/node/bin/node") ? "/home/user/.local/node/bin/node" : process.execPath);

export type ToolResult<T = unknown> = { ok: true; value: T } | { ok: false; error: string };

export interface UpochOptions {
  /** Called with every line the server writes to stderr (diagnostics only). */
  onStderr?: (line: string) => void;
}

export class Upoch {
  private constructor(
    private readonly client: Client,
    private readonly transport: StdioClientTransport,
  ) {}

  static async connect(o: UpochOptions = {}): Promise<Upoch> {
    const transport = new StdioClientTransport({
      command: NODE_BIN,
      args: [UPOCH_CLI, "mcp"],
      env: { ...process.env } as Record<string, string>,
      stderr: "pipe",
    });
    if (transport.stderr) {
      transport.stderr.on("data", (d: Buffer) => o.onStderr?.(d.toString("utf8").trimEnd()));
    }
    const client = new Client({ name: "acme-payouts", version: "1.0.0" });
    await client.connect(transport);
    return new Upoch(client, transport);
  }

  async call<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}): Promise<ToolResult<T>> {
    try {
      const res = await this.client.callTool({ name, arguments: args });
      const text = (res.content as Array<{ type: string; text?: string }>)
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("\n");
      if (res.isError) return { ok: false, error: text };
      try {
        return { ok: true, value: JSON.parse(text) as T };
      } catch {
        return { ok: true, value: text as unknown as T };
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async close(): Promise<void> {
    await this.client.close().catch(() => undefined);
  }
}
