"use client";

import React from "react";

const STATUS_STYLES: Record<
  string,
  { bg: string; text: string; dot: string; label: string }
> = {
  processing: {
    bg: "bg-[#ebf3fa] border-[#b8d4f2]",
    text: "text-[#0a6ed1]",
    dot: "bg-[#0a6ed1] animate-pulse",
    label: "Processing",
  },
  needs_review: {
    bg: "bg-[#fff4e5] border-[#f6c893]",
    text: "text-[#b24b00]",
    dot: "bg-[#e9730c]",
    label: "Needs Review",
  },
  approved: {
    bg: "bg-[#e9f7f2] border-[#a3dfc6]",
    text: "text-[#0b6b49]",
    dot: "bg-[#0f8258]",
    label: "Approved",
  },
  synced: {
    bg: "bg-[#ebf8f1] border-[#9fd7b5]",
    text: "text-[#107e3e]",
    dot: "bg-[#107e3e]",
    label: "Posted to ERP",
  },
  failed: {
    bg: "bg-[#ffebeb] border-[#f4b6b6]",
    text: "text-[#bb0000]",
    dot: "bg-[#bb0000]",
    label: "Exception",
  },
};

export function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? {
    bg: "bg-slate-100 border-slate-300",
    text: "text-slate-700",
    dot: "bg-slate-500",
    label: status,
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold tracking-tight ${style.bg} ${style.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}

export function LanguageBadge({ language }: { language: string }) {
  const labels: Record<string, string> = {
    en: "EN",
    ar: "AR",
    bilingual: "EN/AR",
  };
  return (
    <span className="inline-flex items-center rounded border border-[#d9dfe6] bg-[#f5f6f7] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#556b82]">
      {labels[language] ?? language}
    </span>
  );
}
