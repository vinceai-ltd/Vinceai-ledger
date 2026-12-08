"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  Loader2,
  PlugZap,
  Save,
  Server,
} from "lucide-react";

interface ErpConnectionDto {
  id: string;
  provider: "zoho" | "odoo";
  displayName: string;
  isActive: boolean;
  sandboxMode: boolean;
  hasEnvCredentials: boolean;
  hasStoredCredentials: boolean;
  config: Record<string, string>;
  lastTestedAt: string | null;
  lastStatus: string | null;
  lastSyncAt: string | null;
}

interface EnvStatus {
  geminiConfigured: boolean;
  encryptionConfigured: boolean;
  zohoConfigured: boolean;
  odooConfigured: boolean;
}

export default function ErpSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingProvider, setTestingProvider] = useState<
    "zoho" | "odoo" | null
  >(null);
  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);
  const [connections, setConnections] = useState<ErpConnectionDto[]>([]);
  const [activeProvider, setActiveProvider] = useState<"zoho" | "odoo">(
    "zoho"
  );

  const [zohoSandbox, setZohoSandbox] = useState(true);
  const [zohoRegion, setZohoRegion] = useState("https://www.zohoapis.com");
  const [zohoOrgId, setZohoOrgId] = useState("");
  const [zohoExpenseAcct, setZohoExpenseAcct] = useState("General Purchases");
  const [zohoAccessToken, setZohoAccessToken] = useState("");

  const [odooSandbox, setOdooSandbox] = useState(true);
  const [odooUrl, setOdooUrl] = useState("");
  const [odooDb, setOdooDb] = useState("");
  const [odooJournal, setOdooJournal] = useState("BILL");
  const [odooUsername, setOdooUsername] = useState("");
  const [odooApiKey, setOdooApiKey] = useState("");

  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [testOutput, setTestOutput] = useState<Record<string, unknown> | null>(
    null
  );

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch("/api/erp/settings", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load ERP settings");
      const data = (await res.json()) as {
        connections: ErpConnectionDto[];
        envStatus: EnvStatus;
      };
      setConnections(data.connections);
      setEnvStatus(data.envStatus);

      const active = data.connections.find((c) => c.isActive);
      if (active) setActiveProvider(active.provider);

      const zoho = data.connections.find((c) => c.provider === "zoho");
      if (zoho) {
        setZohoSandbox(zoho.sandboxMode);
        setZohoRegion(zoho.config.regionDomain || "https://www.zohoapis.com");
        setZohoOrgId(zoho.config.organizationId || "");
        setZohoExpenseAcct(
          zoho.config.defaultExpenseAccount || "General Purchases"
        );
      }

      const odoo = data.connections.find((c) => c.provider === "odoo");
      if (odoo) {
        setOdooSandbox(odoo.sandboxMode);
        setOdooUrl(odoo.config.url || "");
        setOdooDb(odoo.config.database || "");
        setOdooJournal(odoo.config.journalCode || "BILL");
      }
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load settings",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch("/api/erp/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activeProvider,
          zoho: {
            sandboxMode: zohoSandbox,
            regionDomain: zohoRegion,
            organizationId: zohoOrgId,
            defaultExpenseAccount: zohoExpenseAcct,
            ...(zohoAccessToken.trim()
              ? { accessToken: zohoAccessToken.trim() }
              : {}),
          },
          odoo: {
            sandboxMode: odooSandbox,
            url: odooUrl,
            database: odooDb,
            journalCode: odooJournal,
            ...(odooUsername.trim() ? { username: odooUsername.trim() } : {}),
            ...(odooApiKey.trim() ? { apiKey: odooApiKey.trim() } : {}),
          },
        }),
      });
      const data = (await res.json()) as {
        connections?: ErpConnectionDto[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to save settings");
      if (data.connections) setConnections(data.connections);
      setZohoAccessToken("");
      setOdooApiKey("");
      setBanner({
        type: "success",
        text: `Communication arrangement saved. Active ERP target: ${activeProvider.toUpperCase()}.`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save settings",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (provider: "zoho" | "odoo") => {
    setTestingProvider(provider);
    setBanner(null);
    setTestOutput(null);
    try {
      const res = await fetch("/api/erp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = (await res.json()) as {
        result?: {
          ok: boolean;
          mode: string;
          message: string;
          details?: Record<string, unknown>;
        };
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || "Connection test failed");
      }
      setTestOutput(data.result as unknown as Record<string, unknown>);
      setBanner({
        type: data.result.ok ? "success" : "error",
        text: `${provider.toUpperCase()} Check (${data.result.mode}): ${data.result.message}`,
      });
      await loadSettings();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Test failed",
      });
    } finally {
      setTestingProvider(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-xs font-medium text-[#556b82]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0070f2]" />
        Loading communication arrangements...
      </div>
    );
  }

  const zohoMeta = connections.find((c) => c.provider === "zoho");
  const odooMeta = connections.find((c) => c.provider === "odoo");

  return (
    <div className="space-y-4">
      <div className="flex flex-col justify-between gap-3 rounded-md border border-[#d9dfe6] bg-white px-5 py-4 sm:flex-row sm:items-center">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#556b82]">
            Integrations (FI-ERP) · AES-256-GCM Credential Vault
          </div>
          <h1 className="mt-0.5 text-xl font-bold tracking-tight text-[#1d2d3e]">
            ERP Communication Arrangements
          </h1>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded bg-[#0070f2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0057c2] disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          Save Configuration
        </button>
      </div>

      {envStatus && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            {
              label: "GEMINI_API_KEY",
              ok: envStatus.geminiConfigured,
              on: "Configured",
              off: "Not Set",
            },
            {
              label: "ENCRYPTION_KEY",
              ok: envStatus.encryptionConfigured,
              on: "AES-256-GCM Ready",
              off: "Not Set",
            },
            {
              label: "Zoho Env Secrets",
              ok: envStatus.zohoConfigured,
              on: "Live Ready",
              off: "Sandbox Dry-Run",
            },
            {
              label: "Odoo Env Secrets",
              ok: envStatus.odooConfigured,
              on: "Live Ready",
              off: "Sandbox Dry-Run",
            },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between rounded-md border border-[#d9dfe6] bg-white px-3.5 py-2.5 text-xs"
            >
              <span className="font-semibold text-[#354a5f]">{item.label}</span>
              <span
                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                  item.ok
                    ? "border-[#9fd7b5] bg-[#ebf8f1] text-[#107e3e]"
                    : "border-[#d9dfe6] bg-[#f5f6f7] text-[#556b82]"
                }`}
              >
                {item.ok ? item.on : item.off}
              </span>
            </div>
          ))}
        </div>
      )}

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-md border px-4 py-2.5 text-xs font-medium ${
            banner.type === "success"
              ? "border-[#9fd7b5] bg-[#ebf8f1] text-[#107e3e]"
              : "border-[#f4b6b6] bg-[#ffebeb] text-[#7f0000]"
          }`}
        >
          {banner.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#107e3e]" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#bb0000]" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Zoho Books */}
        <div
          className={`rounded-md border bg-white p-5 ${
            activeProvider === "zoho"
              ? "border-[#0070f2] ring-1 ring-[#0070f2]"
              : "border-[#d9dfe6]"
          }`}
        >
          <div className="flex items-start justify-between gap-3 border-b border-[#eef1f5] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded border border-[#2c3a4f] bg-[#1b2432] text-white">
                <PlugZap className="h-4 w-4 text-[#66b2ff]" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[#1d2d3e]">
                  Zoho Books (REST API v3)
                </h2>
                <p className="text-[11px] text-[#556b82]">
                  Vendor bill posting via <code>/books/v3/bills</code>
                </p>
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#bcc6d2] bg-[#f5f6f7] px-2.5 py-1 text-xs font-semibold text-[#1d2d3e]">
              <input
                type="radio"
                name="activeProvider"
                checked={activeProvider === "zoho"}
                onChange={() => setActiveProvider("zoho")}
                className="text-[#0070f2]"
              />
              Primary Target
            </label>
          </div>

          <div className="mt-4 space-y-3.5">
            <label className="flex items-center justify-between rounded border border-[#f6c893] bg-[#fff9f0] px-3 py-2 text-xs font-semibold text-[#8a3a00]">
              <span className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-[#e9730c]" />
                Sandbox Dry-Run Mode (logs exact validated JSON payload)
              </span>
              <input
                type="checkbox"
                checked={zohoSandbox}
                onChange={(e) => setZohoSandbox(e.target.checked)}
                className="h-4 w-4 rounded border-[#bcc6d2] text-[#0070f2]"
              />
            </label>

            <div>
              <label className="block text-[11px] font-semibold text-[#556b82]">
                Region API Domain
              </label>
              <input
                type="url"
                value={zohoRegion}
                onChange={(e) => setZohoRegion(e.target.value)}
                placeholder="https://www.zohoapis.com"
                className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Organization ID
                </label>
                <input
                  type="text"
                  value={zohoOrgId}
                  onChange={(e) => setZohoOrgId(e.target.value)}
                  placeholder="e.g. 749102841"
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Default Expense Account
                </label>
                <input
                  type="text"
                  value={zohoExpenseAcct}
                  onChange={(e) => setZohoExpenseAcct(e.target.value)}
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 text-xs focus:border-[#0070f2] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#556b82]">
                OAuth Access Token (AES-256-GCM Encrypted at Rest)
              </label>
              <input
                type="password"
                value={zohoAccessToken}
                onChange={(e) => setZohoAccessToken(e.target.value)}
                placeholder={
                  zohoMeta?.hasStoredCredentials
                    ? "•••••••• (encrypted token stored — enter new value to rotate)"
                    : "Optional if ZOHO_ACCESS_TOKEN Worker secret is set"
                }
                className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between border-t border-[#eef1f5] pt-3">
              <div className="text-[11px] text-[#556b82]">
                {zohoMeta?.lastStatus
                  ? `Last check: ${zohoMeta.lastStatus}`
                  : "Not tested yet"}
              </div>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTest("zoho")}
                className="inline-flex items-center gap-1.5 rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7] disabled:opacity-50"
              >
                {testingProvider === "zoho" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Server className="h-3.5 w-3.5 text-[#0070f2]" />
                )}
                Test Connection
              </button>
            </div>
          </div>
        </div>

        {/* Odoo */}
        <div
          className={`rounded-md border bg-white p-5 ${
            activeProvider === "odoo"
              ? "border-[#0070f2] ring-1 ring-[#0070f2]"
              : "border-[#d9dfe6]"
          }`}
        >
          <div className="flex items-start justify-between gap-3 border-b border-[#eef1f5] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded border border-[#2c3a4f] bg-[#1b2432] text-white">
                <Server className="h-4 w-4 text-[#66b2ff]" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[#1d2d3e]">
                  Odoo Accounting (JSON-RPC)
                </h2>
                <p className="text-[11px] text-[#556b82]">
                  Creates <code>account.move</code> (
                  <code>move_type: &quot;in_invoice&quot;</code>)
                </p>
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#bcc6d2] bg-[#f5f6f7] px-2.5 py-1 text-xs font-semibold text-[#1d2d3e]">
              <input
                type="radio"
                name="activeProvider"
                checked={activeProvider === "odoo"}
                onChange={() => setActiveProvider("odoo")}
                className="text-[#0070f2]"
              />
              Primary Target
            </label>
          </div>

          <div className="mt-4 space-y-3.5">
            <label className="flex items-center justify-between rounded border border-[#f6c893] bg-[#fff9f0] px-3 py-2 text-xs font-semibold text-[#8a3a00]">
              <span className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-[#e9730c]" />
                Sandbox Dry-Run Mode (logs exact JSON-RPC envelope)
              </span>
              <input
                type="checkbox"
                checked={odooSandbox}
                onChange={(e) => setOdooSandbox(e.target.checked)}
                className="h-4 w-4 rounded border-[#bcc6d2] text-[#0070f2]"
              />
            </label>

            <div>
              <label className="block text-[11px] font-semibold text-[#556b82]">
                Odoo Instance URL
              </label>
              <input
                type="url"
                value={odooUrl}
                onChange={(e) => setOdooUrl(e.target.value)}
                placeholder="https://company.odoo.com"
                className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Database Name
                </label>
                <input
                  type="text"
                  value={odooDb}
                  onChange={(e) => setOdooDb(e.target.value)}
                  placeholder="vince-prod"
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Purchase Journal Code
                </label>
                <input
                  type="text"
                  value={odooJournal}
                  onChange={(e) => setOdooJournal(e.target.value)}
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Odoo Username (Encrypted)
                </label>
                <input
                  type="text"
                  value={odooUsername}
                  onChange={(e) => setOdooUsername(e.target.value)}
                  placeholder={
                    odooMeta?.hasStoredCredentials
                      ? "Stored encrypted — enter to update"
                      : "Optional if ODOO_USER is set"
                  }
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Odoo API Key (AES-256-GCM Encrypted)
                </label>
                <input
                  type="password"
                  value={odooApiKey}
                  onChange={(e) => setOdooApiKey(e.target.value)}
                  placeholder={
                    odooMeta?.hasStoredCredentials
                      ? "•••••••• (stored encrypted)"
                      : "Optional if ODOO_API_KEY is set"
                  }
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs focus:border-[#0070f2] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#eef1f5] pt-3">
              <div className="text-[11px] text-[#556b82]">
                {odooMeta?.lastStatus
                  ? `Last check: ${odooMeta.lastStatus}`
                  : "Not tested yet"}
              </div>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTest("odoo")}
                className="inline-flex items-center gap-1.5 rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7] disabled:opacity-50"
              >
                {testingProvider === "odoo" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Server className="h-3.5 w-3.5 text-[#0070f2]" />
                )}
                Test Connection
              </button>
            </div>
          </div>
        </div>
      </div>

      {testOutput && (
        <div className="rounded-md border border-[#d9dfe6] bg-white p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#1d2d3e]">
            Connection Diagnostic Output
          </h3>
          <pre className="mt-2.5 overflow-auto rounded bg-[#1b2432] p-3 text-[11px] text-[#7ee2b8]">
            {JSON.stringify(testOutput, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
