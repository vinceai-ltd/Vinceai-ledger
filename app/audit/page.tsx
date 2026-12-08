"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronRight,
  History,
  Loader2,
  RefreshCw,
} from "lucide-react";

interface AuditLogRow {
  id: string;
  action: string;
  actor: string;
  summary: string;
  diff: unknown;
  documentId: string | null;
  document: {
    id: string;
    fileName: string;
    status: string;
  } | null;
  createdAt: string;
}

const ACTION_BADGES: Record<string, string> = {
  UPLOAD: "bg-[#ebf3fa] text-[#0a6ed1] border-[#b8d4f2]",
  EXTRACT: "bg-[#eef2ff] text-[#3730a3] border-[#c7d2fe]",
  EDIT_DRAFT: "bg-[#fff4e5] text-[#b24b00] border-[#f6c893]",
  OVERRIDE: "bg-[#fff0e6] text-[#9a3412] border-[#fdba74]",
  APPROVE: "bg-[#e9f7f2] text-[#0b6b49] border-[#a3dfc6]",
  ERP_SYNC: "bg-[#ebf8f1] text-[#107e3e] border-[#9fd7b5]",
  ERP_SYNC_FAILED: "bg-[#ffebeb] text-[#bb0000] border-[#f4b6b6]",
  ERP_CONFIG: "bg-[#f5f6f7] text-[#354a5f] border-[#d9dfe6]",
  DELETE: "bg-[#ffebeb] text-[#bb0000] border-[#f4b6b6]",
};

export default function AuditTrailPage() {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState<string>("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = actionFilter
        ? `?action=${encodeURIComponent(actionFilter)}`
        : "";
      const res = await fetch(`/api/audit${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load audit logs");
      const data = (await res.json()) as { logs: AuditLogRow[] };
      setLogs(data.logs);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load audit logs"
      );
    } finally {
      setLoading(false);
    }
  }, [actionFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col justify-between gap-3 rounded-md border border-[#d9dfe6] bg-white px-5 py-4 sm:flex-row sm:items-center">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#556b82]">
            Governance & Compliance (FI-AUD)
          </div>
          <h1 className="mt-0.5 flex items-center gap-2 text-xl font-bold tracking-tight text-[#1d2d3e]">
            <History className="h-5 w-5 text-[#0070f2]" />
            Change Documents & Audit Log
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter by action"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
          >
            <option value="">All Event Types</option>
            <option value="UPLOAD">UPLOAD</option>
            <option value="EXTRACT">EXTRACT</option>
            <option value="EDIT_DRAFT">EDIT_DRAFT</option>
            <option value="OVERRIDE">OVERRIDE</option>
            <option value="APPROVE">APPROVE</option>
            <option value="ERP_SYNC">ERP_SYNC</option>
            <option value="ERP_SYNC_FAILED">ERP_SYNC_FAILED</option>
            <option value="ERP_CONFIG">ERP_CONFIG</option>
            <option value="DELETE">DELETE</option>
          </select>

          <button
            type="button"
            onClick={() => void loadLogs()}
            className="inline-flex items-center gap-1.5 rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#f4b6b6] bg-[#ffebeb] px-4 py-2.5 text-xs text-[#7f0000]">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-md border border-[#d9dfe6] bg-white">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-xs font-medium text-[#556b82]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0070f2]" />
            Loading audit change documents...
          </div>
        ) : logs.length === 0 ? (
          <div className="py-16 text-center text-xs text-[#556b82]">
            No change documents recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-[#eef1f5]">
            {logs.map((log) => {
              const isExpanded = Boolean(expandedIds[log.id]);
              const badgeStyle =
                ACTION_BADGES[log.action] ??
                "bg-[#f5f6f7] text-[#354a5f] border-[#d9dfe6]";

              return (
                <div key={log.id} className="px-4 py-3 hover:bg-[#f7f9fc]">
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${badgeStyle}`}
                      >
                        {log.action}
                      </span>
                      <span className="text-xs font-medium text-[#1d2d3e]">
                        {log.summary}
                      </span>
                      {log.document && (
                        <Link
                          href={`/documents/${log.document.id}`}
                          className="rounded border border-[#d9dfe6] bg-[#f5f6f7] px-2 py-0.5 text-[11px] font-semibold text-[#0070f2] hover:underline"
                        >
                          {log.document.fileName}
                        </Link>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-[#556b82]">
                      <span className="font-mono">{log.actor}</span>
                      <span className="tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                      {log.diff !== null && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(log.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#bcc6d2] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7]"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          JSON Diff
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && log.diff !== null && (
                    <pre className="mt-2.5 max-h-72 overflow-auto rounded bg-[#1b2432] p-3 text-[11px] text-[#7ee2b8]">
                      {JSON.stringify(log.diff, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
