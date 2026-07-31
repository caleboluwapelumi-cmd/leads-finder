import { WEBSITE_STATUS_LABELS } from "@/lib/leads/status";
import type { SocialPlatform, WebsiteStatus } from "@/lib/leads/types";

/**
 * Colour encodes **prospect value**, not website health — this is a pitch list,
 * so the strongest lead is the most prominent and a working site is muted into
 * the background. Every badge carries its label as text, so colour is never the
 * only thing distinguishing them.
 */
const BADGE_CLASSES: Record<WebsiteStatus, string> = {
  no_site:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  broken: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  parked:
    "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  social_only: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  has_site: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
};

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  other: "Social",
};

export function StatusBadge({
  status,
  socialPlatform,
}: {
  status: WebsiteStatus;
  socialPlatform?: SocialPlatform | null;
}) {
  // For a social-only lead the platform *is* the useful detail — which inbox to
  // send the DM to — so it replaces the generic label.
  const label =
    status === "social_only" && socialPlatform
      ? PLATFORM_LABELS[socialPlatform]
      : WEBSITE_STATUS_LABELS[status];

  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${BADGE_CLASSES[status]}`}
    >
      {label}
    </span>
  );
}
