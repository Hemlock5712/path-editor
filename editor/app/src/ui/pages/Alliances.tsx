// The Plan page's Alliances view: pick an event and each alliance's teams, and see what they would score. In Auto, pick each
// team's auto, side and wait, and they play together on the field. In Teleop, see where each team drives and scores from. Draw on
// either. It needs no Claude.

import { Circle, Eye, EyeOff, MoveUpRight, Pencil, PencilOff, RefreshCw, Square, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { autosHere, autoWords, bestSets, colourIn, mapsHere, MOST_WAIT, playLineup, ROBOTS, SIDES, slotFor, teamsAt, type Autos, type Maps, type Side, type Slot } from "../../plan/lineup.ts";
import { CLAUDE_COLOUR, drawMarks, PEN_COLOURS, type Tool } from "../../plan/marks.ts";
import { drawMatch, mappedIn, teleopWords, WHENS, type Show } from "../../plan/matchMap.ts";
import { bumperOf } from "../../plan/plate.ts";
import type { Scene } from "../../plan/player.ts";
import { predictionWords, predictor, type Predictor } from "../../plan/predict.ts";
import { PALETTE } from "../../plan/teamColours.ts";
import type { ViewItem } from "../../plan/wire.ts";
import { alliances, changeSlot, clearMarks, lastPen, openEvent, pickColour, setPart, setPen, setSlots, showMaps, startAlliances, undoLine } from "../../state/alliances.ts";
import { usePlanProject } from "../../state/plan.ts";
import { useStore } from "../../state/store.ts";
import { Button, IconButton, NumberField, Portal, Segmented, SelectField, Switch, useDismiss, usePopoverPosition } from "../controls.tsx";
import { useEditor } from "../panels/common.tsx";
import { SearchSelect } from "../SearchSelect.tsx";

/** What is on the field for who is picked: autos to play, or in teleop maps to draw over it. */
export function useAlliances() {
  const { event, lineup, part, show, when, off, marks } = useStore(alliances, (s) => s);
  const { field, robot } = usePlanProject().project;
  const alliance = useEditor((s) => s.view.alliance);
  const autos = useMemo(() => event && autosHere({ event, robot, field }), [event, robot, field]);
  const maps = useMemo(() => event && mapsHere({ event, field }, when), [event, field, when]);
  const played = useMemo(() => autos && playLineup(lineup, autos), [lineup, autos]);
  const mapped = useMemo(() => (part === "teleop" && maps ? mappedIn(lineup, maps, off) : []), [part, maps, lineup, off]);
  const over = useMemo((): Scene["over"] => (ctx, view) => {
    drawMatch(ctx, view, mapped, show, field, alliance);
    drawMarks(ctx, view, marks[part]);
  }, [mapped, show, field, marks, part, alliance]);
  const item: ViewItem | null = part === "auto" ? (played?.item ?? null) : null;
  return { autos, maps, played, item, over, flat: part === "teleop" };
}

const TOOLS: readonly (readonly [Tool, string, typeof Pencil])[] = [["line", "Pen", Pencil], ["arrow", "Arrow", MoveUpRight], ["circle", "Circle", Circle], ["box", "Rectangle", Square]];

/** What to draw with, over the field: a shape, one of the usual colours or a team's, and what to take back. */
export function PenBar() {
  const { event, lineup, pen, tool, marks, part } = useStore(alliances, (s) => s);
  if (!event) return null;
  const has = (by: "you" | "claude") => marks[part].some((m) => m.by === by);
  return (
    <div className="pen-bar" role="group" aria-label="Draw on the field">
      <IconButton label={pen ? "Stop drawing" : "Draw on the field"} onClick={() => setPen(pen ? null : lastPen())} testId="pen">
        {pen ? <PencilOff size={18} /> : <Pencil size={18} />}
      </IconButton>
      {pen && (
        <>
          <div role="group" aria-label="What to draw">
            {TOOLS.map(([kind, name, Icon]) => (
              <IconButton key={kind} label={name} pressed={tool === kind} onClick={() => alliances.set({ tool: kind })}>
                <Icon size={18} />
              </IconButton>
            ))}
          </div>
          <div role="group" aria-label="Color">
            {PEN_COLOURS.map(([name, colour]) => (
              <IconButton key={name} label={name} pressed={pen === colour} onClick={() => setPen(colour)}>
                <i style={{ background: colour }} />
              </IconButton>
            ))}
            {SIDES.flatMap((side) => lineup[side].map(({ team }, i) => [team, colourIn(lineup, side, i)] as const)).map(([team, colour]) => (
              <button key={team} type="button" className="pen-team" aria-pressed={pen === colour} onClick={() => setPen(colour)} data-testid={`pen-${team}`}>
                <i style={{ background: colour }} /> {team}
              </button>
            ))}
          </div>
        </>
      )}
      {has("you") && (
        <div role="group" aria-label="Take back">
          <IconButton label="Undo the last one" onClick={undoLine} testId="pen-undo">
            <Undo2 size={18} />
          </IconButton>
          <IconButton label="Clear what I drew" onClick={() => clearMarks("you")} testId="pen-clear">
            <Trash2 size={18} />
          </IconButton>
        </div>
      )}
      {has("claude") && (
        <button type="button" className="pen-team" onClick={() => clearMarks("claude")} data-testid="pen-clear-claude">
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

// ------------------------------------------------------------------------------ who plays

const TITLES: Readonly<Record<Side, string>> = { ours: "Our alliance", theirs: "Opponents" };

/** An alliance's name on its bumpers' colour, as its robots' numbers are on the field. */
function Title({ side }: { side: Side }) {
  const alliance = useEditor((s) => s.view.alliance);
  return <span className="alliance-bumper" style={{ background: bumperOf(side, alliance) }}>{TITLES[side]}</span>;
}

/** A team's colour, and a click to change it: its own, one of ours, or any. */
function ColourPick({ team, colour }: { team: string; colour: string }) {
  const own = useStore(alliances, (s) => s.colours[team]) ?? [];
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const style = usePopoverPosition(button, open, 212);
  useDismiss(open, () => setOpen(false), button, box);
  const swatch = (c: string, name: string) => (
    <button key={c} type="button" className="alliance-swatch" aria-label={name} aria-pressed={c === colour} onClick={() => (pickColour(team, c), setOpen(false), button.current?.focus())}>
      <i style={{ background: c }} />
    </button>
  );
  return (
    <>
      <button ref={button} type="button" className="alliance-swatch" aria-label={`${team}'s color`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid={`colour-${team}`}>
        <i style={{ background: colour }} />
      </button>
      {open && (
        <Portal>
          <div ref={box} className="popover alliance-colours" style={style} role="dialog" aria-label={`${team}'s color`}>
            {own.map((c, i) => swatch(c, `Their own, ${i + 1}`))}
            {PALETTE.filter((c) => !own.includes(c)).map((c, i) => swatch(c, `Color ${i + 1}`))}
            <label>
              Any color <input type="color" value={colour} onChange={(e) => pickColour(team, e.target.value)} data-testid={`any-colour-${team}`} />
            </label>
          </div>
        </Portal>
      )}
    </>
  );
}

/** Shows these teams' maps in teleop, or hides them. */
function ShowMaps({ name, teams, id }: { name: string; teams: readonly string[]; id: string }) {
  const { part, off } = useStore(alliances, (s) => s);
  if (part !== "teleop" || teams.length === 0) return null;
  const shown = teams.some((t) => !off.includes(t));
  return (
    <IconButton label={`${shown ? "Hide" : "Show"} ${name} on the field`} onClick={() => showMaps(teams, !shown)} testId={`show-${id}`}>
      {shown ? <Eye size={16} /> : <EyeOff size={16} />}
    </IconButton>
  );
}

/** Both alliances' teams, for auto and teleop alike, and how the match would come out. */
function Teams({ autos, predicted }: { autos: Autos; predicted: Predictor }) {
  const { event, lineup, names } = useStore(alliances, (s) => s);
  const teams = useMemo(() => teamsAt(event!), [event]);
  const picked = SIDES.flatMap((side) => lineup[side].map((s) => s.team));
  const options = teams.filter((t) => !picked.includes(t)).map((t) => ({ value: t, label: t, hint: names[t] ?? "" }));
  const prediction = predicted.predict(...(SIDES.map((side) => lineup[side].map((s) => s.team)) as [string[], string[]]));
  const words = predictionWords(prediction);
  return (
    <>
      <div className="alliance-sides">
        {SIDES.map((side) => (
          <section key={side} aria-label={TITLES[side]} data-testid={`alliance-${side}`}>
            <h3 className="alliance-title">
              <Title side={side} />
              {prediction.score[side] !== null && <span data-testid={`score-${side}`}>about {Math.round(prediction.score[side])} points</span>}
              <ShowMaps name={TITLES[side].toLowerCase()} teams={lineup[side].map((s) => s.team)} id={side} />
            </h3>
            <ul>
              {lineup[side].map(({ team }, i) => {
                const scores = predicted.expected(team);
                return (
                  <li key={team} className="alliance-team" aria-label={team} data-testid={`team-${team}`}>
                    <ColourPick team={team} colour={colourIn(lineup, side, i)} />
                    <b>{team}</b>
                    <span className="alliance-name" title={names[team]}>{names[team]}</span>
                    {scores && <span className="hint" title={`Points in fuel a match, over ${scores.matches}`}>{Math.round(scores.points)}</span>}
                    <ShowMaps name={team} teams={[team]} id={team} />
                    <IconButton label={`Take ${team} out`} onClick={() => setSlots(side, lineup[side].filter((s) => s.team !== team))}>
                      <X size={16} />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
            {lineup[side].length < ROBOTS && (
              <SearchSelect inline label="Add a team" value="" placeholder="Add a team" search="Number or name" options={options} onChange={(team) => setSlots(side, [...lineup[side], slotFor(team, autos)])} testId={`add-${side}`} />
            )}
          </section>
        ))}
      </div>
      {words && (
        <section aria-label="Predicted score" data-testid="prediction">
          <h3>Predicted: {words}</h3>
          <p className="hint">From the fuel each robot was tracked scoring. On 382 past matches this picked the winner 84% of the time, and a score was usually about a fifth off.</p>
        </section>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------ what each does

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
  const { part, names } = useStore(alliances, (s) => s);
  return (
    <li className="alliance-robot" aria-label={slot.team} data-testid={`robot-${slot.team}`}>
      <div className="alliance-team">
        <i style={{ background: colour }} />
        <b>{slot.team}</b>
        <span className="alliance-name">{names[slot.team]}</span>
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

function Alliance({ side, fuel, autos, maps }: { side: Side; fuel: number | null; autos: Autos; maps: Maps }) {
  const { lineup, part } = useStore(alliances, (s) => s);
  const slots = lineup[side];
  if (slots.length === 0) return null;
  const teams = slots.map((s) => s.team);
  return (
    <section aria-label={`${TITLES[side]} in ${part}`}>
      <h3 className="alliance-title">
        <Title side={side} />
        {part === "auto" && fuel !== null && <span data-testid={`fuel-${side}`}>about {fuel} fuel</span>}
      </h3>
      <ul>
        {slots.map((s, i) => (
          <Robot key={s.team} side={side} slot={s} colour={colourIn(lineup, side, i)} autos={autos} maps={maps} />
        ))}
      </ul>
      {part === "auto" && <Best side={side} teams={teams.join(" ")} autos={autos} />}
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
  const { event, part, show, when } = useStore(alliances, (s) => s);
  const predicted = useMemo(() => event && predictor(event), [event]);
  useEffect(startAlliances, []);
  return (
    <>
      <Event />
      {autos && maps && predicted && (
        <>
          <Teams autos={autos} predicted={predicted} />
          <Segmented label="Part of the match" value={part} options={[{ value: "auto", label: "Auto" }, { value: "teleop", label: "Teleop" }]} onChange={setPart} />
          {part === "teleop" && <Segmented label="What to show" value={show} options={SHOWS} onChange={(v) => alliances.set({ show: v })} />}
          {part === "teleop" && <SelectField inline label="Matches" value={when} options={WHENS} onChange={(v) => alliances.set({ when: v })} testId="when" />}
          <div className="alliance-sides">
            {SIDES.map((side) => <Alliance key={side} side={side} fuel={played?.fuel[side] ?? null} autos={autos} maps={maps} />)}
          </div>
          {part === "auto" && played && <Trouble of={played.trouble} />}
          <p className="hint">What they did before, about 0.4 m out. {part === "auto" ? "Ask the teams what they will run." : "Fuel is an estimate. Defense is a guess from where they drove and how little they shot."}</p>
        </>
      )}
    </>
  );
}
const SHOWS: readonly { readonly value: Show; readonly label: string }[] = [{ value: "time", label: "Heat map" }, { value: "shots", label: "Shots" }, { value: "trips", label: "Trips" }];
