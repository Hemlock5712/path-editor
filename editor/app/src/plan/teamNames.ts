// What the teams at an event are called, from Statbotics, so that they can be found by name.

export type TeamNames = Readonly<Record<string, string>>;

/** Empty for an event they don't have. */
export async function fetchNames(event: string, get: typeof fetch = fetch): Promise<TeamNames> {
  const reply = await get(`https://api.statbotics.io/v3/team_events?event=${encodeURIComponent(event)}&limit=1000`);
  if (!reply.ok) throw new Error(`Statbotics answered with an error, ${reply.status}`);
  const teams = (await reply.json()) as readonly { readonly team: number | string; readonly team_name?: string | null }[];
  return Object.fromEntries(teams.flatMap(({ team, team_name }) => (team_name ? [[String(team), team_name]] : [])));
}
