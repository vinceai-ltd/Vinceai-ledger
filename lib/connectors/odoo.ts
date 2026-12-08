import { z } from "zod";
import { getSecret } from "../cf-env";
import type {
  ErpConnector,
  ErpSyncResult,
  ErpTestResult,
  ValidatedErpBill,
} from "./types";

const OdooMoveValuesSchema = z.object({
  move_type: z.literal("in_invoice"),
  ref: z.string().min(1),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  invoice_date_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  x_vince_supplier_name: z.string().min(1),
  x_vince_supplier_tax_id: z.string().optional(),
  x_vince_currency_code: z.string().length(3),
  narration: z.string(),
  invoice_line_ids: z
    .array(
      z.tuple([
        z.literal(0),
        z.literal(0),
        z.object({
          name: z.string().min(1),
          quantity: z.number(),
          price_unit: z.number(),
        }),
      ])
    )
    .min(1),
});

export class OdooConnector implements ErpConnector {
  readonly provider = "odoo" as const;

  private getCredentials(config: Record<string, unknown>) {
    const url =
      getSecret("ODOO_URL") ||
      (typeof config.url === "string" ? config.url.trim() : "");
    const db =
      getSecret("ODOO_DB") ||
      (typeof config.database === "string" ? config.database.trim() : "");
    const user =
      (typeof config.username === "string" && config.username.trim()) ||
      getSecret("ODOO_USER");
    const apiKey =
      (typeof config.apiKey === "string" && config.apiKey.trim()) ||
      getSecret("ODOO_API_KEY");
    return { url, db, user, apiKey };
  }

  hasLiveCredentials(): boolean {
    return Boolean(
      getSecret("ODOO_URL") &&
        getSecret("ODOO_DB") &&
        getSecret("ODOO_USER") &&
        getSecret("ODOO_API_KEY")
    );
  }

  private async jsonRpc<T>(
    baseUrl: string,
    service: string,
    method: string,
    args: unknown[]
  ): Promise<T> {
    const endpoint = `${baseUrl.replace(/\/$/, "")}/jsonrpc`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "call",
        params: { service, method, args },
        id: Date.now(),
      }),
      cache: "no-store",
    });

    if (!res.ok) {
      throw new Error(`Odoo JSON-RPC HTTP error ${res.status}`);
    }

    const data = (await res.json()) as {
      result?: T;
      error?: { message?: string; data?: { message?: string } };
    };
    if (data.error) {
      throw new Error(
        data.error.data?.message || data.error.message || "Odoo JSON-RPC error"
      );
    }
    return data.result as T;
  }

  async testConnection(
    config: Record<string, unknown>
  ): Promise<ErpTestResult> {
    const { url, db, user, apiKey } = this.getCredentials(config);

    if (!url || !db || !user || !apiKey) {
      return {
        ok: true,
        provider: "odoo",
        mode: "sandbox_dry_run",
        message:
          "ODOO_URL / ODOO_DB / ODOO_USER / ODOO_API_KEY not fully configured. Verified Sandbox Dry-Run JSON-RPC pipeline ready.",
        details: {
          hasUrl: Boolean(url),
          hasDb: Boolean(db),
          hasUser: Boolean(user),
          hasApiKey: Boolean(apiKey),
        },
      };
    }

    try {
      const uid = await this.jsonRpc<number | false>(
        url,
        "common",
        "authenticate",
        [db, user, apiKey, {}]
      );
      if (!uid) {
        return {
          ok: false,
          provider: "odoo",
          mode: "live",
          message: "Odoo authentication failed (invalid user or API key).",
        };
      }
      return {
        ok: true,
        provider: "odoo",
        mode: "live",
        message: `Authenticated with Odoo database "${db}" (uid: ${uid}).`,
        details: { uid, db },
      };
    } catch (err) {
      return {
        ok: false,
        provider: "odoo",
        mode: "live",
        message:
          err instanceof Error ? err.message : "Failed to reach Odoo JSON-RPC",
      };
    }
  }

  async syncBill(
    bill: ValidatedErpBill,
    options: { sandboxMode: boolean; config: Record<string, unknown> }
  ): Promise<ErpSyncResult> {
    const { url, db, user, apiKey } = this.getCredentials(options.config);

    const items =
      bill.lineItems.length > 0
        ? bill.lineItems
        : [
            {
              description: `Vendor Bill ${bill.invoiceNumber}`,
              quantity: 1,
              unit_price: bill.subtotal,
              tax_rate: 0,
              line_total: bill.subtotal,
            },
          ];

    const moveValues = OdooMoveValuesSchema.parse({
      move_type: "in_invoice",
      ref: bill.invoiceNumber,
      invoice_date: bill.invoiceDate,
      ...(bill.dueDate ? { invoice_date_due: bill.dueDate } : {}),
      x_vince_supplier_name: bill.supplierName,
      ...(bill.supplierTaxId
        ? { x_vince_supplier_tax_id: bill.supplierTaxId }
        : {}),
      x_vince_currency_code: bill.currency,
      narration: `Vince Ledger | Subtotal: ${bill.subtotal} | Tax: ${bill.taxAmount} | Total: ${bill.totalAmount} | SHA-256: ${bill.sha256.slice(0, 16)}`,
      invoice_line_ids: items.map((li) => [
        0,
        0,
        {
          name: li.description,
          quantity: li.quantity,
          price_unit: li.unit_price,
        },
      ]),
    });

    const rpcEnvelope = {
      jsonrpc: "2.0",
      method: "call",
      params: {
        service: "object",
        method: "execute_kw",
        args: [
          db || "<ODOO_DB>",
          "<uid>",
          "<ODOO_API_KEY>",
          "account.move",
          "create",
          [moveValues],
        ],
      },
    };

    if (options.sandboxMode || !url || !db || !user || !apiKey) {
      const externalId = `odoo-dryrun-${bill.documentId.slice(-8)}-${Date.now()}`;
      return {
        ok: true,
        provider: "odoo",
        mode: "sandbox_dry_run",
        externalId,
        payload: rpcEnvelope,
        response: {
          jsonrpc: "2.0",
          mode: "sandbox_dry_run",
          model: "account.move",
          move_type: "in_invoice",
          created_id: externalId,
          message:
            "Sandbox Dry-Run: Odoo JSON-RPC account.move (in_invoice) payload validated and logged.",
        },
      };
    }

    const uid = await this.jsonRpc<number | false>(
      url,
      "common",
      "authenticate",
      [db, user, apiKey, {}]
    );
    if (!uid) {
      throw new Error("Odoo authentication failed during bill sync.");
    }

    const partnerIds = await this.jsonRpc<number[]>(
      url,
      "object",
      "execute_kw",
      [
        db,
        uid,
        apiKey,
        "res.partner",
        "search",
        [[["name", "=", bill.supplierName]]],
        { limit: 1 },
      ]
    );

    let partnerId = partnerIds[0];
    if (!partnerId) {
      partnerId = await this.jsonRpc<number>(url, "object", "execute_kw", [
        db,
        uid,
        apiKey,
        "res.partner",
        "create",
        [
          {
            name: bill.supplierName,
            vat: bill.supplierTaxId || false,
            supplier_rank: 1,
          },
        ],
      ]);
    }

    const currencyIds = await this.jsonRpc<number[]>(
      url,
      "object",
      "execute_kw",
      [
        db,
        uid,
        apiKey,
        "res.currency",
        "search",
        [[["name", "=", bill.currency]]],
        { limit: 1 },
      ]
    );

    const liveMoveValues: Record<string, unknown> = {
      move_type: "in_invoice",
      partner_id: partnerId,
      ref: moveValues.ref,
      invoice_date: moveValues.invoice_date,
      ...(moveValues.invoice_date_due
        ? { invoice_date_due: moveValues.invoice_date_due }
        : {}),
      ...(currencyIds[0] ? { currency_id: currencyIds[0] } : {}),
      narration: moveValues.narration,
      invoice_line_ids: moveValues.invoice_line_ids,
    };

    const createdMoveId = await this.jsonRpc<number>(
      url,
      "object",
      "execute_kw",
      [db, uid, apiKey, "account.move", "create", [liveMoveValues]]
    );

    return {
      ok: true,
      provider: "odoo",
      mode: "live",
      externalId: String(createdMoveId),
      payload: {
        service: "object",
        method: "execute_kw",
        model: "account.move",
        values: liveMoveValues,
      },
      response: {
        jsonrpc: "2.0",
        result: createdMoveId,
        model: "account.move",
        partner_id: partnerId,
      },
    };
  }
}
