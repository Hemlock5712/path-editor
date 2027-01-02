// The Plan page's Alliances view: pick an event and each alliance's teams, then each team's auto, side and wait, and they play
// together on the field. It needs no Claude.

import { RefreshCw, X } from "lucide-react";
import { useEffect, useMemo } from "react";
import { bestSets, autosHere, autoWords, MOST_WAIT, playLineup, ROBOTS, slotFor, teamsAt, type Played, type Side, type Slot } from "../../plan/lineup.ts";
import { coloursOf } from "../../plan/partners.ts";
import { alliances, changeSlot, openEvent, setSlots, startAlliances } from "../../state/alliances.ts";
import { usePlanProject } from "../../state/plan.ts";
import { useStore } from "../../state/store.ts";
import { Button, IconButton, NumberField, SelectField, Switch } from "../controls.tsx";
import { SearchSelect } from "../SearchSelect.tsx";

type Autos = ReturnType<typeof autosHere>;

function useAutos(): Autos | null {
  const event = useStore(alliances, (s) => s.event);
  const { field, robot } = usePlanProject().project;
  return useMemo(() => event && autosHere({ event, robot, field }), [event, robot, field]);
}

/** What plays, of who is picked. */
export function usePlayed(): Played | null {
  const lineup = useStore(alliances, (s) => s.lineup);
  const autos = useAutos();
  return useMemo(() => autos && playLineup(lineup, autos), [lineup, autos]);
}

function Event() {
  const { code, event, loading, error, events } = useStore(alliances, (s) => s);
  const size = events.find((e) => e.code === code)?.bytes;
  const megabytes = size === undefined ? "" : `, ${Math.round(size / 1e6)} MB`;
  return (
    <section aria-label="Event">
      <SearchSelect label="Event" value={code} placeholder="Pick an event" options={events.map((e) => ({ value: e.code, label: e.name, hint: e.code, also: e.fullName }))} onChange={(v) => void openEvent(v)} testId="alliances-event" />
      <div className="alliance-event hint" role="status" data-testid="alliances-status">
        {loading ? <span>Downloading{megabytes}. It is kept for when you have no internet.</span> : event ? <span>{event.matches} matches, as of {event.changed.slice(5, 16)}</span> : !error && <span>Teams' autos, tracked from match video by FRC Vision Scout.</span>}
        {event && !loading && (
          <IconButton label={`Look for newer matches${megabytes}`} onClick={() => void openEvent(code, true)} testId="alliances-newer">
            <RefreshCw size={16} />
          </IconButton>
        )}
      </div>
      {error && <p className="plan-old" role="alert">{error}</p>}
    </section>
  );
}

function Robot({ side, slot, colour, autos }: { side: Side; slot: Slot; colour: string; autos: Autos }) {
  const slots = useStore(alliances, (s) => s.lineup[side]);
  const { field } = usePlanProject().project;
  const ran = autos(slot.team);
  const change = (to: Partial<Slot>) => changeSlot(side, slot.team, to);
  return (
    <li className="alliance-robot" aria-label={slot.team} data-testid={`robot-${slot.team}`}>
      <div className="alliance-team">
        <i style={{ background: colour }} />
        <b>{slot.team}</b>
        <IconButton label={`Take ${slot.team} out`} onClick={() => setSlots(side, slots.filter((s) => s !== slot))}>
          <X size={16} />
        </IconButton>
      </div>
      {slot.auto === null || ran.length === 0 ? (
        <p className="hint">No auto seen well enough.</p>
      ) : (
        <>
          <SelectField inline label={`${slot.team}'s auto`} value={slot.auto} options={ran.map((a) => ({ value: a.id, label: autoWords(a, field) }))} onChange={(auto) => change({ auto })} />
          <div className="alliance-how">
            <Switch label="Other side" checked={slot.mirrored} onChange={(mirrored) => change({ mirrored })} />
            <NumberField label="Wait" unit="s" value={slot.wait} min={0} max={MOST_WAIT} step={0.5} onCommit={(wait) => change({ wait })} testId={`wait-${slot.team}`} />
          </div>
        </>
      )}
    </li>
  );
}

function Alliance({ side, title, fuel, autos }: { side: Side; title: string; fuel: number | null; autos: Autos }) {
  const { event, lineup } = useStore(alliances, (s) => s);
  const slots = lineup[side];
  const teams = useMemo(() => teamsAt(event!), [event]);
  const taken = [...lineup.ours, ...lineup.theirs].map((s) => s.team);
  const colours = coloursOf(slots.map(() => (side === "theirs" ? { opponent: true } : {})));
  // another wait or side is another choice, not another question
  const picked = slots.map((s) => s.team).join(" ");
  const best = useMemo(() => bestSets(picked ? picked.split(" ") : [], autos), [picked, autos]);
  return (
    <section aria-label={title} data-testid={`alliance-${side}`}>
      <h3 className="alliance-title">
        {title} {fuel !== null && <span data-testid={`fuel-${side}`}>about {fuel} fuel</span>}
      </h3>
      <ul>
        {slots.map((s, i) => (
          <Robot key={s.team} side={side} slot={s} colour={colours[i]!} autos={autos} />
        ))}
      </ul>
      {slots.length < ROBOTS && (
        <SearchSelect inline label="Add a team" value="" placeholder="Add a team" options={teams.filter((t) => !taken.includes(t)).map((t) => ({ value: t, label: t }))} onChange={(team) => setSlots(side, [...slots, slotFor(team, autos)])} testId={`add-${side}`} />
      )}
      {best.length > 0 && (
        <div className="alliance-best" role="group" aria-label={`${title}: the best together`}>
          <span className="hint">Best together</span>
          {best.map((b, i) => (
            <Button key={i} onClick={() => setSlots(side, b.slots)} testId={`best-${side}`}>
              {b.fuel} fuel{b.slots.some((s) => s.wait > 0) ? ", with a wait" : ""}{b.touch ? ", brief touch" : ""}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

export function Alliances({ played }: { played: Played | null }) {
  const autos = useAutos();
  useEffect(startAlliances, []);
  return (
    <>
      <Event />
      {autos && (
        <>
          <Alliance side="ours" title="Our alliance" fuel={played?.fuel.ours ?? null} autos={autos} />
          <Alliance side="theirs" title="Opponents" fuel={played?.fuel.theirs ?? null} autos={autos} />
        </>
      )}
      {played && (
        <section aria-label="In each other's way" data-testid="alliances-trouble">
          <h3>In each other's way</h3>
          {played.trouble.length > 0 ? <ul className="alliance-trouble">{played.trouble.map((t) => <li key={t}>{t}</li>)}</ul> : <p>Nobody touches.</p>}
          <p className="hint">What they ran before, about 0.4 m out. Ask the teams what they will run.</p>
        </section>
      )}
    </>
  );
}
