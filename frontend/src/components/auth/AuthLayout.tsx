"use client";

import React from "react";
import { AuthVisualPanel } from "@/components/auth/AuthVisualPanel";
import { CypraonBrandMark } from "@/components/auth/CypraonBrandMark";

export function AuthLayout({ children }: { children: React.ReactNode }) {
  const currentYear = new Date().getFullYear();

  return (
    <div className="min-h-dvh flex flex-col bg-white text-[#0B293F] antialiased">
      {/* A. Corporate Header */}
      <header className="w-full h-16 shrink-0 bg-white border-b border-[#E2E8F0] px-4 sm:px-8 flex items-center justify-between">
        <CypraonBrandMark />
      </header>

      {/* B. Main Two-Column Authentication Section */}
      <main
        id="main-content"
        className="flex-1 w-full grid grid-cols-1 lg:grid-cols-[55%_45%]"
      >
        {/* Left Visual Section (55% on lg+) */}
        <section
          aria-hidden="true"
          className="hidden lg:flex items-stretch justify-center bg-[#F5F8FA] p-5 xl:p-7"
        >
          <AuthVisualPanel />
        </section>

        {/* Right Authentication Section (45% on lg+, 100% on mobile/tablet) */}
        <section className="flex items-center justify-center bg-white px-5 py-8 sm:px-10 lg:px-12">
          <div className="w-full max-w-[440px]">{children}</div>
        </section>
      </main>

      {/* C. Corporate Footer */}
      <footer className="w-full shrink-0 bg-white border-t border-[#E2E8F0] px-4 sm:px-8 py-3.5 text-center sm:text-left text-xs text-[#64748B]">
        © {currentYear} Cypraon Private Limited
      </footer>
    </div>
  );
}
