import type { Metadata } from "next";
import { AppShell } from "@/components/TopNav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vince AI Ledger | Enterprise AP Automation & VAT/TRN Reconciliation",
  description:
    "Enterprise document-to-ERP ingestion, deterministic VAT/TRN compliance, and Zoho/Odoo posting by Vince AI Ltd.",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/brand/vinceai-ledger-icon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
