// A colour for each robot on the field: its team's own (frc-colors.com) where that shows on the dark field and is unlike the
// others', or else one of ours. The user can change it.

import { CLAUDE_COLOUR } from "./marks.ts";

/** Ours, first for our alliance and then for the opponents: they read apart on the dark field. */
export const PALETTE = ["#c77dff", "#4ade80", "#22d3ee", "#fb923c", "#fde047", "#f9a8d4", "#a3e635", "#60a5fa", "#f87171"] as const;
/** A team's main and second colours. */
export type TeamColours = Readonly<Record<string, readonly string[]>>;

/** Lightness, green to red and blue to yellow (OKLab), 0 to 1: as far apart as two colours look. */
function look(hex: string): readonly [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const [l, m, s] = [0.4122 * r + 0.5363 * g + 0.0515 * b, 0.2119 * r + 0.6807 * g + 0.1074 * b, 0.0883 * r + 0.2817 * g + 0.63 * b].map(Math.cbrt) as [number, number, number];
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
}
const apart = (a: string, b: string) => Math.hypot(...look(a).map((v, i) => v - look(b)[i]!));

/** Darker than this is hard to see on the field; greyer than this looks like part of it. */
const LIGHT = 0.62;
const COLOURED = 0.07;
/** Nearer than this, two are hard to tell apart. */
const APART = 0.16;
/** And from Claude's pink: only its drawings are in that, so nearer will do. */
const APART_FROM_CLAUDE = 0.12;

/** The colour made light enough: brighter as far as that goes, which keeps it as strong, and then with white in it. */
function lit(hex: string): string {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const most = 255 / Math.max(1, ...rgb);
  for (let k = 0; ; k += 0.05) {
    const [brighter, white] = [1 + (most - 1) * Math.min(1, k), Math.max(0, k - 1)];
    const mixed = `#${rgb.map((v) => Math.round(v * brighter * (1 - white) + 255 * white).toString(16).padStart(2, "0")).join("")}`;
    if (white >= 1 || look(mixed)[0] >= LIGHT) return mixed;
  }
}

/** A colour for a team among those that have one. `from` is where in ours to start. */
export function colourFor(own: readonly string[], taken: readonly string[], from = 0): string {
  const free = (c: string) => taken.every((t) => apart(c, t) >= APART) && apart(c, CLAUDE_COLOUR) >= APART_FROM_CLAUDE;
  const coloured = (c: string) => Math.hypot(look(c)[1], look(c)[2]) >= COLOURED;
  const ours = [...PALETTE.slice(from), ...PALETTE.slice(0, from)];
  // as it is before made lighter, and a lighter one only while it keeps its colour
  return [...own.filter((c) => look(c)[0] >= LIGHT), ...own.map(lit)].find((c) => coloured(c) && free(c)) ?? ours.find(free) ?? ours.find((c) => !taken.includes(c)) ?? ours[0]!;
}

const HEX = /^#[0-9a-f]{6}$/i;
/** The colours of these teams, those that are known. */
export async function fetchColours(teams: readonly string[], get: typeof fetch = fetch): Promise<TeamColours> {
  const reply = await get(`https://api.frc-colors.com/v1/team?${teams.map((t) => `team=${encodeURIComponent(t)}`).join("&")}`);
  if (!reply.ok) throw new Error(`frc-colors.com answered with an error, ${reply.status}`);
  const { teams: found } = (await reply.json()) as { teams: Readonly<Record<string, { readonly colors: { readonly primaryHex: string; readonly secondaryHex: string } | null }>> };
  return Object.fromEntries(Object.entries(found).map(([team, { colors }]) => [team, colors ? [colors.primaryHex, colors.secondaryHex].filter((c) => HEX.test(c)) : []]));
}
