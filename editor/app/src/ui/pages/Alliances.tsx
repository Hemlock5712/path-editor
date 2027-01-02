// The Plan page's Alliances view: pick an event and each alliance's teams. In Auto, pick each team's auto, side and wait, and they
// play together on the field. In Teleop, see where each team drives and scores from. Draw on either. It needs no Claude.

import { Eye, EyeOff, Pencil, RefreshCw, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useMemo } from "react";
import { autosHere, autoWords, bestSets, COLOURS, mapsHere, MOST_WAIT, playLineup, ROBOTS, slotFor, teamsAt, type Autos, type Maps, type Side, type Slot } from "../../plan/lineup.ts";
import { CLAUDE_COLOUR, drawMarks, PEN_COLOURS } from "../../plan/marks.ts";
import { drawMatch, mappedIn, teleopWords, WHENS, type Show } from "../../plan/matchMap.ts";
import type { Scene } from "../../plan/player.ts";
import type { ViewItem } from "../../plan/wire.ts";
import { alliances, changeSlot, clearMarks, lastPen, openEvent, setPart, setPen, setSlots, startAlliances, toggleMap, undoLine } from "../../state/alliances.ts";
import { usePlanProject } from "../../state/plan.ts";
import { useStore } from "../../state/store.ts";
import { Button, IconButton, NumberField, Segmented, SelectField, Switch } from "../controls.tsx";
import { SearchSelect } from "../SearchSelect.tsx";

/** What is on the field for who is picked: autos to play, or in teleop maps to draw over it. */
export function useAlliances() {
  const { event, lineup, part, show, when, off, marks } = useStore(alliances, (s) => s);
  const { field, robot } = usePlanProject().project;
  const autos = useMemo(() => event && autosHere({ event, robot, field }), [event, robot, field]);
  const maps = useMemo(() => event && mapsHere({ event, field }, when), [event, field, when]);
  const played = useMemo(() => autos && playLineup(lineup, autos), [lineup, autos]);
  const mapped = useMemo(() => (part === "teleop" && maps ? mappedIn(lineup, maps, off) : []), [part, maps, lineup, off]);
  const over = useMemo((): Scene["over"] => (ctx, view) => {
    drawMatch(ctx, view, mapped, show, field);
    drawMarks(ctx, view, marks[part]);
  }, [mapped, show, field, marks, part]);
  const item: ViewItem | null = part === "auto" ? (played?.item ?? null) : null;
  return { autos, maps, played, item, over, flat: part === "teleop" };
}

/** The pen, over the field: on or off, its colour, and what to take back. */
export function PenBar() {
  const { event, pen, marks, part } = useStore(alliances, (s) => s);
  if (!event) return null;
  const has = (by: "you" | "claude") => marks[part].some((m) => m.by === by);
  return (
    <div className="pen-bar" role="group" aria-label="Draw on the field">
      <IconButton label={pen ? "Stop drawing" : "Draw on the field"} pressed={pen !== null} onClick={() => setPen(pen ? null : lastPen())} testId="pen">
        <Pencil size={18} />
      </IconButton>
      {pen && PEN_COLOURS.map(([name, colour]) => (
        <IconButton key={name} label={name} pressed={pen === colour} onClick={() => setPen(colour)}>
          <i style={{ background: colour }} />
        </IconButton>
      ))}
      {has("you") && (
        <>
          <IconButton label="Undo the last line" onClick={undoLine} testId="pen-undo">
            <Undo2 size={18} />
          </IconButton>
          <IconButton label="Clear what I drew" onClick={() => clearMarks("you")} testId="pen-clear">
            <Trash2 size={18} />
          </IconButton>
        </>
      )}
      {has("claude") && (
        <button type="button" className="pen-claude" onClick={() => clearMarks("claude")} data-testid="pen-clear-claude">
          <i style={{ background: CLAUDE_COLOUR }} /> Clear Claude's
        </button>
      )}
    </div>
  );
}

function Event() {
  const { code, event, loading, error, events } = useStore(alliances, (s) => s);
  const size = events.find((e) => e.code === code)?.bytes;
  const megabytes = size === undefined ? "" : `, ${Math.round(size / 1e6)} MB`;
  return (
    <section aria-label="Event">
      <SearchSelect label="Event" value={code} placeholder="Pick an event" options={events.map((e) => ({ value: e.code, label: e.name, hint: e.code, also: e.fullName }))} onChange={(v) => void openEvent(v)} testId="alliances-event" />
      <div className="alliance-event hint" role="status" data-testid="alliances-status">
        {loading ? <span>Downloading{megabytes}. It is kept for when you have no internet.</span> : event ? <span>{event.matches} matches, as of {event.changed.slice(5, 16)}</span> : !error && <span>Teams' matches, tracked from video by FRC Vision Scout.</span>}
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

/** Which auto it runs, from where and when. */
function AutoOf({ side, slot, autos }: { side: Side; slot: Slot; autos: Autos }) {
  const { field } = usePlanProject().project;
  const ran = autos(slot.team);
  const change = (to: Partial<Slot>) => changeSlot(side, slot.team, to);
  if (slot.auto === null || ran.length === 0) return <p className="hint">No auto seen well enough.</p>;
  return (
    <>
      <SelectField inline label={`${slot.team}'s auto`} value={slot.auto} options={ran.map((a) => ({ value: a.id, label: autoWords(a, field) }))} onChange={(auto) => change({ auto })} />
      <div className="alliance-how">
        <Switch label="Other side" checked={slot.mirrored} onChange={(mirrored) => change({ mirrored })} />
        <NumberField label="Wait" unit="s" value={slot.wait} min={0} max={MOST_WAIT} step={0.5} onCommit={(wait) => change({ wait })} testId={`wait-${slot.team}`} />
      </div>
    </>
  );
}

function TeleopOf({ of: { map, of } }: { of: ReturnType<Maps> }) {
  const { show, when } = useStore(alliances, (s) => s);
  const defense = when === "all" && map.defense.length > 0;
  return (
    <p className="hint" data-testid={`teleop-${map.team}`}>
      {teleopWords(map, show)}. {when !== "all" ? `${map.matches.length} of ${of} matches.` : defense && <b>Likely played defense in {map.defense.length} of {of}.</b>}
    </p>
  );
}

function Robot({ side, slot, colour, autos, maps }: { side: Side; slot: Slot; colour: string; autos: Autos; maps: Maps }) {
  const { lineup, part, off } = useStore(alliances, (s) => s);
  const shown = !off.includes(slot.team);
  return (
    <li className="alliance-robot" aria-label={slot.team} data-testid={`robot-${slot.team}`}>
      <div className="alliance-team">
        <i style={{ background: colour }} />
        <b>{slot.team}</b>
        {part === "teleop" && (
          <IconButton label={`${shown ? "Hide" : "Show"} ${slot.team} on the field`} onClick={() => toggleMap(slot.team)} testId={`show-${slot.team}`}>
            {shown ? <Eye size={16} /> : <EyeOff size={16} />}
          </IconButton>
        )}
        <IconButton label={`Take ${slot.team} out`} onClick={() => setSlots(side, lineup[side].filter((s) => s !== slot))}>
          <X size={16} />
        </IconButton>
      </div>
      {part === "auto" ? <AutoOf side={side} slot={slot} autos={autos} /> : <TeleopOf of={maps(slot.team)} />}
    </li>
  );
}

/** The sets of these teams' autos that score the most. */
function Best({ side, teams, autos }: { side: Side; teams: string; autos: Autos }) {
  const best = useMemo(() => bestSets(teams ? teams.split(" ") : [], autos), [teams, autos]);
  if (best.length === 0) return null;
  return (
    <div className="alliance-best" role="group" aria-label="The best together">
      <span className="hint">Best together</span>
      {best.map((b, i) => (
        <Button key={i} onClick={() => setSlots(side, b.slots)} testId={`best-${side}`}>
          {b.fuel} fuel{b.slots.some((s) => s.wait > 0) ? ", with a wait" : ""}{b.touch ? ", brief touch" : ""}
        </Button>
      ))}
    </div>
  );
}

function Alliance({ side, title, fuel, autos, maps }: { side: Side; title: string; fuel: number | null; autos: Autos; maps: Maps }) {
  const { event, lineup, part } = useStore(alliances, (s) => s);
  const slots = lineup[side];
  const teams = useMemo(() => teamsAt(event!), [event]);
  const taken = [...lineup.ours, ...lineup.theirs].map((s) => s.team);
  return (
    <section aria-label={title} data-testid={`alliance-${side}`}>
      <h3 className="alliance-title">
        {title} {part === "auto" && fuel !== null && <span data-testid={`fuel-${side}`}>about {fuel} fuel</span>}
      </h3>
      <ul>
        {slots.map((s, i) => (
          <Robot key={s.team} side={side} slot={s} colour={COLOURS[side][i]!} autos={autos} maps={maps} />
        ))}
      </ul>
      {slots.length < ROBOTS && (
        <SearchSelect inline label="Add a team" value="" placeholder="Add a team" options={teams.filter((t) => !taken.includes(t)).map((t) => ({ value: t, label: t }))} onChange={(team) => setSlots(side, [...slots, slotFor(team, autos)])} testId={`add-${side}`} />
      )}
      {part === "auto" && <Best side={side} teams={slots.map((s) => s.team).join(" ")} autos={autos} />}
    </section>
  );
}

function Trouble({ of }: { of: readonly string[] }) {
  return (
    <section aria-label="In each other's way" data-testid="alliances-trouble">
      <h3>In each other's way</h3>
      {of.length > 0 ? <ul className="alliance-trouble">{of.map((t) => <li key={t}>{t}</li>)}</ul> : <p>Nobody touches.</p>}
    </section>
  );
}

export function Alliances({ on: { autos, maps, played } }: { on: ReturnType<typeof useAlliances> }) {
  const { part, show, when } = useStore(alliances, (s) => s);
  useEffect(startAlliances, []);
  return (
    <>
      <Event />
      {autos && maps && (
        <>
          <Segmented label="Part of the match" value={part} options={[{ value: "auto", label: "Auto" }, { value: "teleop", label: "Teleop" }]} onChange={setPart} />
          {part === "teleop" && <Segmented label="What to show" value={show} options={SHOWS} onChange={(v) => alliances.set({ show: v })} />}
          {part === "teleop" && <SelectField inline label="Matches" value={when} options={WHENS} onChange={(v) => alliances.set({ when: v })} testId="when" />}
          <Alliance side="ours" title="Our alliance" fuel={played?.fuel.ours ?? null} autos={autos} maps={maps} />
          <Alliance side="theirs" title="Opponents" fuel={played?.fuel.theirs ?? null} autos={autos} maps={maps} />
          {part === "auto" && played && <Trouble of={played.trouble} />}
          <p className="hint">What they did before, about 0.4 m out. {part === "auto" ? "Ask the teams what they will run." : "Fuel is an estimate. Defense is a guess from where they drove and how little they shot."}</p>
        </>
      )}
    </>
  );
}
const SHOWS: readonly { readonly value: Show; readonly label: string }[] = [{ value: "time", label: "Heat map" }, { value: "shots", label: "Shots" }, { value: "trips", label: "Trips" }];
