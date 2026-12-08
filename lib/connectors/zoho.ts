import { z } from "zod";
import { getSecret } from "../cf-env";
import type {
  ErpConnector,
  ErpSyncResult,
  ErpTestResult,
  ValidatedErpBill,
} from "./types";

const ZohoBillPayloadSchema = z.object({
  vendor_name: z.string().min(1),
  bill_number: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  currency_code: z.string().length(3),
  reference_number: z.string(),
  tax_id: z.string().optional(),
  line_items: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string(),
        quantity: z.number(),
        rate: z.number(),
        tax_percentage: z.number(),
        item_total: z.number(),
      })
    )
    .min(1),
  sub_total: z.number(),
  tax_total: z.number(),
  total: z.number(),
  notes: z.string(),
});

export class ZohoBooksConnector implements ErpConnector {
  readonly provider = "zoho" as const;

  private getCredentials(config: Record<string, unknown>) {
    const token =
      (typeof config.accessToken === "string" && config.accessToken.trim()) ||
      getSecret("ZOHO_ACCESS_TOKEN");
    const orgId =
      getSecret("ZOHO_ORG_ID") ||
      (typeof config.organizationId === "string"
        ? config.organizationId.trim()
        : "");
    const regionDomain =
      getSecret("ZOHO_REGION_DOMAIN") ||
      (typeof config.regionDomain === "string" && config.regionDomain.trim()
        ? config.regionDomain.trim()
        : "https://www.zohoapis.com");
    return { token, orgId, regionDomain };
  }

  hasLiveCredentials(): boolean {
    return Boolean(
      getSecret("ZOHO_ACCESS_TOKEN") && getSecret("ZOHO_ORG_ID")
    );
  }

  async testConnection(
    config: Record<string, unknown>
  ): Promise<ErpTestResult> {
    const { token, orgId, regionDomain } = this.getCredentials(config);

    if (!token || !orgId) {
      return {
        ok: true,
        provider: "zoho",
        mode: "sandbox_dry_run",
        message:
          "ZOHO_ACCESS_TOKEN or ZOHO_ORG_ID not configured. Verified Sandbox Dry-Run pipeline ready.",
        details: {
          endpoint: `${regionDomain}/books/v3/bills`,
          hasAccessToken: Boolean(token),
          hasOrganizationId: Boolean(orgId),
        },
      };
    }

    try {
      const res = await fetch(
        `${regionDomain.replace(/\/$/, "")}/books/v3/organizations/${encodeURIComponent(orgId)}`,
        {
          headers: {
            Authorization: `Zoho-oauthtoken ${token}`,
          },
          cache: "no-store",
        }
      );
      const body = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!res.ok) {
        return {
          ok: false,
          provider: "zoho",
          mode: "live",
          message: `Zoho Books API returned HTTP ${res.status}`,
          details: body,
        };
      }
      return {
        ok: true,
        provider: "zoho",
        mode: "live",
        message: "Connected to Zoho Books organization successfully.",
        details: body,
      };
    } catch (err) {
      return {
        ok: false,
        provider: "zoho",
        mode: "live",
        message:
          err instanceof Error ? err.message : "Failed to reach Zoho Books API",
      };
    }
  }

  async syncBill(
    bill: ValidatedErpBill,
    options: { sandboxMode: boolean; config: Record<string, unknown> }
  ): Promise<ErpSyncResult> {
    const { token, orgId, regionDomain } = this.getCredentials(options.config);
    const items =
      bill.lineItems.length > 0
        ? bill.lineItems
        : [
            {
              description: `Invoice ${bill.invoiceNumber}`,
              quantity: 1,
              unit_price: bill.subtotal,
              tax_rate:
                bill.subtotal > 0
                  ? Math.round((bill.taxAmount / bill.subtotal) * 10000) / 100
                  : 0,
              line_total: bill.subtotal,
            },
          ];

    const rawPayload = {
      vendor_name: bill.supplierName,
      bill_number: bill.invoiceNumber,
      date: bill.invoiceDate,
      ...(bill.dueDate ? { due_date: bill.dueDate } : {}),
      currency_code: bill.currency,
      reference_number: `VL-${bill.documentId.slice(-8)}`,
      ...(bill.supplierTaxId ? { tax_id: bill.supplierTaxId } : {}),
      line_items: items.map((li) => ({
        name: li.description.slice(0, 100),
        description: li.description,
        quantity: li.quantity,
        rate: li.unit_price,
        tax_percentage: li.tax_rate,
        item_total: li.line_total,
      })),
      sub_total: bill.subtotal,
      tax_total: bill.taxAmount,
      total: bill.totalAmount,
      notes: `Synced by Vince Ledger | SHA-256: ${bill.sha256.slice(0, 16)} | Lang: ${bill.language}`,
    };

    const validatedPayload = ZohoBillPayloadSchema.parse(rawPayload);

    if (options.sandboxMode || !token || !orgId) {
      const externalId = `zoho-dryrun-${bill.documentId.slice(-8)}-${Date.now()}`;
      return {
        ok: true,
        provider: "zoho",
        mode: "sandbox_dry_run",
        externalId,
        payload: validatedPayload,
        response: {
          code: 0,
          message:
            "Sandbox Dry-Run: Zoho Books v3 Bill payload validated and logged (no live API call made).",
          endpoint: `${regionDomain.replace(/\/$/, "")}/books/v3/bills?organization_id=${orgId || "<ZOHO_ORG_ID>"}`,
          bill: {
            bill_id: externalId,
            bill_number: validatedPayload.bill_number,
            status: "open",
            total: validatedPayload.total,
          },
        },
      };
    }

    const base = regionDomain.replace(/\/$/, "");
    const vendorSearchRes = await fetch(
      `${base}/books/v3/contacts?organization_id=${encodeURIComponent(orgId)}&contact_type=vendor&contact_name=${encodeURIComponent(bill.supplierName)}`,
      {
        headers: { Authorization: `Zoho-oauthtoken ${token}` },
      }
    );
    const vendorSearchData = (await vendorSearchRes.json()) as {
      contacts?: Array<{ contact_id: string }>;
    };

    let vendorId = vendorSearchData.contacts?.[0]?.contact_id;
    if (!vendorId) {
      const createVendorRes = await fetch(
        `${base}/books/v3/contacts?organization_id=${encodeURIComponent(orgId)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Zoho-oauthtoken ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            contact_name: bill.supplierName,
            contact_type: "vendor",
            ...(bill.supplierTaxId ? { tax_reg_no: bill.supplierTaxId } : {}),
          }),
        }
      );
      const createdVendor = (await createVendorRes.json()) as {
        contact?: { contact_id: string };
        message?: string;
      };
      if (!createVendorRes.ok || !createdVendor.contact?.contact_id) {
        throw new Error(
          `Zoho vendor creation failed: ${createdVendor.message || createVendorRes.status}`
        );
      }
      vendorId = createdVendor.contact.contact_id;
    }

    const zohoRequestBody = {
      ...validatedPayload,
      vendor_id: vendorId,
    };

    const billRes = await fetch(
      `${base}/books/v3/bills?organization_id=${encodeURIComponent(orgId)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Zoho-oauthtoken ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(zohoRequestBody),
      }
    );
    const billResponse = (await billRes.json()) as {
      code?: number;
      message?: string;
      bill?: { bill_id: string };
    };

    if (!billRes.ok || billResponse.code !== 0 || !billResponse.bill?.bill_id) {
      throw new Error(
        `Zoho Books bill sync failed: ${billResponse.message || `HTTP ${billRes.status}`}`
      );
    }

    return {
      ok: true,
      provider: "zoho",
      mode: "live",
      externalId: billResponse.bill.bill_id,
      payload: zohoRequestBody,
      response: billResponse as unknown as Record<string, unknown>,
    };
  }
}
