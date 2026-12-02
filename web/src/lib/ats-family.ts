import type { AtsLogoId } from "../components/review/ats-logos.tsx";

const LOGO_IDS: readonly AtsLogoId[] = [
  "greenhouse",
  "lever",
  "ashby",
  "smartrecruiters",
  "personio",
  "workable",
  "recruitee",
  "bamboohr",
];

/**
 * @param ats The application's ATS family.
 * @returns The logo id, or null when the family has no logo; the card then shows the family's initials.
 */
export function atsLogoFor(ats: string): AtsLogoId | null {
  return LOGO_IDS.find((id) => id === ats) ?? null;
}
