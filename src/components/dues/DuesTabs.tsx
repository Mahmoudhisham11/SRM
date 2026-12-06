"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/useI18n";

/** Dues has two tools: the Analysis (with the Status Report) and the Payment Scenarios. */
export function DuesTabs() {
  const { t } = useI18n();
  const pathname = usePathname();
  const tabs = [
    { href: "/dues", label: t("dues.tab.analysis"), active: !pathname.startsWith("/dues/scenarios") },
    { href: "/dues/scenarios", label: t("dues.tab.scenarios"), active: pathname.startsWith("/dues/scenarios") },
  ];
  return (
    <nav aria-label={t("nav.dues")} className="flex w-fit gap-1 rounded-full bg-surface-2 p-1">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${tab.active ? "bg-surface text-berry shadow-sm" : "text-ink-3 hover:text-ink"}`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
