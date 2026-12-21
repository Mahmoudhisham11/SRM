import { SubcontractorsPage } from "@/components/dues/SubcontractorsPage";

// Pages render client-side behind Firebase Auth (see AppShell).
export const instant = false;

export default function Subcontractors() {
  return <SubcontractorsPage />;
}
