"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  ChevronRight,
  FileSpreadsheet,
  History,
  Menu,
  PlugZap,
  ShieldCheck,
  X,
} from "lucide-react";

const NAV_GROUPS = [
  {
    title: "Accounts Payable",
    items: [
      {
        href: "/",
        label: "Supplier Invoices",
        code: "AP-INV",
        icon: FileSpreadsheet,
      },
    ],
  },
  {
    title: "ERP & Master Data",
    items: [
      {
        href: "/settings/erp",
        label: "ERP Connectors",
        code: "FI-ERP",
        icon: PlugZap,
      },
    ],
  },
  {
    title: "Governance & Audit",
    items: [
      {
        href: "/audit",
        label: "Change Documents",
        code: "FI-AUD",
        icon: History,
      },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const isRouteActive = (href: string) =>
    href === "/"
      ? pathname === "/" || pathname.startsWith("/documents")
      : pathname.startsWith(href);

  const currentSection =
    pathname.startsWith("/documents")
      ? "Invoice Verification (MIRO)"
      : pathname.startsWith("/settings/erp")
        ? "Communication Arrangements"
        : pathname.startsWith("/audit")
          ? "Audit & Change Documents"
          : "Manage Supplier Invoices";

  return (
    <div className="flex min-h-screen flex-col bg-[#f5f6f7] text-[#1d2d3e]">
      {/* SAP Fiori Global Shell Bar */}
      <header className="sticky top-0 z-40 flex h-12 items-center justify-between border-b border-[#2c3a4f] bg-[#1b2432] px-4 text-white">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="inline-flex h-8 w-8 items-center justify-center rounded text-slate-300 hover:bg-[#2a374c] hover:text-white lg:hidden"
            aria-label="Toggle navigation"
          >
            {mobileNavOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <Menu className="h-4 w-4" />
            )}
          </button>

          <Link href="/" className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/brand/vinceai-ledger-logo-light.svg"
              alt="Vince AI Ledger"
              className="h-7 w-auto"
            />
          </Link>

          <div className="hidden items-center gap-1.5 border-l border-[#35465f] pl-3 text-xs text-slate-300 md:flex">
            <span className="font-medium text-slate-400">Workspace</span>
            <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
            <span className="font-semibold text-white">{currentSection}</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="hidden items-center gap-1.5 rounded border border-[#35465f] bg-[#243042] px-2.5 py-1 text-[11px] font-medium text-slate-200 sm:flex">
            <ShieldCheck className="h-3.5 w-3.5 text-[#36d399]" />
            <span>D1 + KV · Gemini 2.5</span>
          </div>
          <div className="flex items-center gap-1.5 rounded border border-[#35465f] bg-[#243042] px-2.5 py-1 text-[11px] font-medium text-slate-200">
            <Building2 className="h-3.5 w-3.5 text-[#66b2ff]" />
            <span>VINCE-AE01 · Demo SME</span>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        {/* SAP Fiori Left Navigation Rail */}
        <aside
          className={`${
            mobileNavOpen ? "fixed inset-y-12 left-0 z-30 block" : "hidden"
          } w-60 shrink-0 border-r border-[#d9dfe6] bg-white lg:static lg:block`}
        >
          <div className="flex h-full flex-col justify-between p-3">
            <div className="space-y-5">
              {NAV_GROUPS.map((group) => (
                <div key={group.title}>
                  <div className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#6a7d91]">
                    {group.title}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = isRouteActive(item.href);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMobileNavOpen(false)}
                          className={`group flex items-center justify-between rounded px-2.5 py-2 text-[13px] font-medium transition-colors ${
                            active
                              ? "border-l-[3px] border-[#0070f2] bg-[#ebf3fa] font-semibold text-[#0057c2]"
                              : "border-l-[3px] border-transparent text-[#354a5f] hover:bg-[#f5f6f7] hover:text-[#1d2d3e]"
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <Icon
                              className={`h-4 w-4 ${
                                active
                                  ? "text-[#0070f2]"
                                  : "text-[#6a7d91] group-hover:text-[#1d2d3e]"
                              }`}
                            />
                            {item.label}
                          </span>
                          <span className="font-mono text-[10px] text-[#788ca0]">
                            {item.code}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded border border-[#d9dfe6] bg-[#f5f6f7] p-3">
              <div className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/brand/vinceai-ledger-icon.svg"
                  alt="Vince AI Ltd"
                  className="h-6 w-6"
                />
                <div className="leading-tight">
                  <div className="text-[11px] font-bold text-[#1d2d3e]">
                    Vince AI Ltd
                  </div>
                  <div className="text-[10px] text-[#556b82]">
                    AP & VAT/TRN Engine
                  </div>
                </div>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-[#556b82]">
                Deterministic tax & arithmetic verification prior to ERP
                posting.
              </p>
            </div>
          </div>
        </aside>

        {/* Main Workspace Canvas */}
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-[1440px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

export { AppShell as TopNav };
