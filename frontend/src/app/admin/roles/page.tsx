"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Roles & Permissions is now integrated inside Users & Access Management.
// Keep this route as a redirect for backward compatibility with existing links and bookmarks.
export default function AdminRolesRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/admin/users?tab=roles");
  }, [router]);
  return null;
}
