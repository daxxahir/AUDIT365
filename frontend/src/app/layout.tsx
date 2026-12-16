import type { Metadata } from "next";
import "@/styles/globals.css";
import { AppShell } from "@/layouts/AppShell";

export const metadata: Metadata = {
  title: "AUDIT360 — Enterprise Continuous Software Auditing Platform",
  description: "Internal continuous software auditing, configuration, database, and compliance platform.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
