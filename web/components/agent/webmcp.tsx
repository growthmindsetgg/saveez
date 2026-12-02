"use client";

import { useEffect } from "react";
import { WEBMCP_TOOLS, type WebMcpTool } from "./webmcp-tools";

/**
 * WebMCP: offers a few READ-ONLY SaveEZ tools to an AI agent running in the visitor's browser
 * (document.modelContext, or navigator.modelContext in older builds). Nothing here can sign,
 * send or change anything: each tool calls a public GET endpoint of /api/agent, under the same
 * name as the REST and MCP tool (the list is in webmcp-tools.ts).
 */

type ModelContext = { registerTool: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => unknown };

export function WebMcp() {
  useEffect(() => {
    const mc = (document as Document & { modelContext?: ModelContext }).modelContext ?? (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
    if (!mc || typeof mc.registerTool !== "function") return;
    const controller = new AbortController();
    const handles: unknown[] = [];
    for (const tool of WEBMCP_TOOLS) {
      try {
        const h = mc.registerTool(tool, { signal: controller.signal });
        if (h && typeof (h as Promise<unknown>).catch === "function") (h as Promise<unknown>).catch(() => {});
        handles.push(h);
      } catch {
        /* a browser without this tool slot: skip it */
      }
    }
    return () => {
      controller.abort();
      for (const h of handles) {
        const u = (h as { unregister?: () => void } | null)?.unregister;
        if (typeof u === "function") u.call(h);
      }
    };
  }, []);
  return null;
}
