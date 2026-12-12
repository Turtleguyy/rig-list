import type { CriterionResult } from "@/lib/rig-types";

export const MARKS: Record<CriterionResult, { mark: string; label: string; className: string }> = {
  yes: { mark: "✔", label: "Yes", className: "text-good" },
  partial: { mark: "~", label: "Partly", className: "text-warn" },
  no: { mark: "✖", label: "No", className: "text-bad" },
  unknown: { mark: "?", label: "Unknown", className: "text-muted" },
};
