// What FRC Vision Scout doesn't say of an event: what its teams are called, and who plays in each match, those to come too.
// From Statbotics (statbotics.io).

import type { Result } from "./visionScout.ts";

export type TeamNames = Readonly<Record<string, string>>;
/** A match that was played or is to be: each alliance's teams, in the order of their stations. */
export interface Scheduled {
  readonly match: string;
  readonly red: readonly string[];
  readonly blue: readonly string[];
}

async function ask<T>(what: string, event: string, get: typeof fetch): Promise<readonly T[]> {
  const reply = await get(`https://api.statbotics.io/v3/${what}?event=${encodeURIComponent(event)}&limit=1000`);
  if (!reply.ok) throw new Error(`Statbotics answered with an error, ${reply.status}`);
  return (await reply.json()) as readonly T[];
}

/** Empty for an event they don't have. */
export async function fetchNames(event: string, get: typeof fetch = fetch): Promise<TeamNames> {
  const teams = await ask<{ readonly team: number | string; readonly team_name?: string | null }>("team_events", event, get);
  return Object.fromEntries(teams.flatMap(({ team, team_name }) => (team_name ? [[String(team), team_name]] : [])));
}

const LEVELS = ["qm", "ef", "qf", "sf", "f"] as const;
const partsOf = (match: string) => {
  const [, level = "", first = "", second] = /^([a-z]+)(\d+)(?:m(\d+))?$/.exec(match) ?? [];
  return { level, first: Number(first), second: Number(second ?? 0) };
};
/** In the order they are played. */
export function inOrder(matches: readonly Scheduled[]): Scheduled[] {
  const order = ({ match }: Scheduled) => {
    const { level, first, second } = partsOf(match);
    return [LEVELS.indexOf(level as "qm"), first, second] as const;
  };
  return [...matches].sort((a, b) => order(a).reduce((by, v, i) => by || v - order(b)[i]!, 0));
}

/** "qm12" is Qual 12; the playoffs count up to the finals. */
export function matchName(match: string): string {
  const { level, first, second } = partsOf(match);
  if (level === "qm") return `Qual ${first}`;
  if (level === "sf") return `Playoff ${first}${second > 1 ? `, replay ${second - 1}` : ""}`;
  return level === "f" ? `Final ${second}` : match;
}

/** Only those with teams: a playoff match has none until they are known. */
export async function fetchMatches(event: string, get: typeof fetch = fetch): Promise<Scheduled[]> {
  type Alliance = { readonly team_keys: readonly (number | string)[] };
  const matches = await ask<{ readonly key: string; readonly alliances: { readonly red: Alliance; readonly blue: Alliance } }>("matches", event, get);
  return inOrder(matches.map(({ key, alliances: { red, blue } }) => ({ match: key.split("_")[1] ?? key, red: red.team_keys.map(String), blue: blue.team_keys.map(String) })).filter((m) => m.red.length > 0 && m.blue.length > 0));
}

/** Those that were tracked, for when there is no internet to ask with. */
export function trackedMatches(results: readonly Result[]): Scheduled[] {
  const by = new Map<string, (readonly string[])[]>();
  for (const { match, teams } of results) by.set(match, [...(by.get(match) ?? []), teams]);
  // each match's red is before its blue
  return inOrder([...by].flatMap(([match, [red, blue]]) => (red && blue ? [{ match, red, blue }] : [])));
}
