import React from "react";

export function CypraonBrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/cypraon-logo.png"
        alt="Cypraon Private Limited"
        width={compact ? 28 : 32}
        height={compact ? 28 : 32}
        className="h-8 w-auto object-contain shrink-0"
      />
      <div className="flex flex-col leading-none">
        <span className="text-[15px] font-bold tracking-[0.14em] text-[#0B293F]">
          CYPRAON
        </span>
        {!compact && (
          <span className="text-[9.5px] font-medium tracking-[0.18em] text-[#64748B] uppercase mt-0.5">
            Private Limited
          </span>
        )}
      </div>
    </div>
  );
}
