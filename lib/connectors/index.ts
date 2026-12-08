import { OdooConnector } from "./odoo";
import type { ErpConnector, ErpProvider } from "./types";
import { ZohoBooksConnector } from "./zoho";

export type {
  ErpConnector,
  ErpProvider,
  ErpSyncResult,
  ErpTestResult,
  ValidatedErpBill,
} from "./types";

const connectors: Record<ErpProvider, ErpConnector> = {
  zoho: new ZohoBooksConnector(),
  odoo: new OdooConnector(),
};

export function getErpConnector(provider: ErpProvider): ErpConnector {
  return connectors[provider];
}
