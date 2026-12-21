"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Alerts and Findings are combined under a single workspace (/findings) with Alerts as the first tab.
export default function AlertsRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/findings?tab=alerts");
  }, [router]);
  return null;
}
