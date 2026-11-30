import type { ToolName } from "./tools.ts";

/** Query string to tool arguments for the read tools' GET form. Unknown keys are kept so the strict schema refuses them. */
export function queryArgs(tool: ToolName, q: URLSearchParams): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of q) {
    // `out.__proto__ = ...` would not create a field; define it so the strict schema refuses it by name.
    if (k === "__proto__") {
      Object.defineProperty(out, k, { value: v, enumerable: true, configurable: true, writable: true });
      continue;
    }
    if (k === "q" && tool === "search_markets") out.query = v;
    else if (k === "q" && (tool === "get_quote" || tool === "get_stock_aggregate")) out.ticker = v;
    else if (k === "sizesUsd") out.sizesUsd = v.split(",").filter(Boolean).map(Number);
    else out[k] = v;
  }
  return out;
}
