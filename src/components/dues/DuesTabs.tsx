"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/useI18n";

/** Dues has three tools: the Analysis (with the Status Report), the Payment Scenarios and the Subcontractors' dues. */
export function DuesTabs() {
  const { t } = useI18n();
  const pathname = usePathname();
  const tabs = [
    { href: "/dues", label: t("dues.tab.analysis"), active: !pathname.startsWith("/dues/scenarios") && !pathname.startsWith("/dues/subcontractors") },
    { href: "/dues/scenarios", label: t("dues.tab.scenarios"), active: pathname.startsWith("/dues/scenarios") },
    { href: "/dues/subcontractors", label: t("dues.tab.subcontractors"), active: pathname.startsWith("/dues/subcontractors") },
  ];
  return (
    <nav aria-label={t("nav.dues")} className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-full bg-surface-2 p-1">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors ${tab.active ? "bg-surface text-berry shadow-sm" : "text-ink-3 hover:text-ink"}`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
