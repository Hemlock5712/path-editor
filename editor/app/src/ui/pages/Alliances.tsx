// The Plan page's match: pick an event and each alliance's teams, and see what they would score. In Auto, pick each
// team's auto, side and wait, and they play together on the field. In Teleop, see where each team drives and scores from. Draw on
// either. It needs no Claude.

import { ArrowLeftRight, Circle, Eye, EyeOff, MoveUpRight, Pencil, PencilOff, RefreshCw, Square, Trash2, Undo2, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { autosHere, autoWords, bestSets, colourIn, mapsHere, MOST_WAIT, playLineup, ROBOTS, SIDES, slotFor, teamsAt, type Autos, type Maps, type Side, type Slot } from "../../plan/lineup.ts";
import { CLAUDE_COLOUR, drawMarks, PEN_COLOURS, type Tool } from "../../plan/marks.ts";
import { drawMatch, FACTS, mappedIn, teleopFacts, WHENS, type Show } from "../../plan/matchMap.ts";
import { bumperOf } from "../../plan/plate.ts";
import type { Scene } from "../../plan/player.ts";
import { predictionWords, predictor, type Predictor } from "../../plan/predict.ts";
import { matchName } from "../../plan/statbotics.ts";
import { PALETTE } from "../../plan/teamColours.ts";
import type { ViewItem } from "../../plan/wire.ts";
import { alliances, changeSlot, clearMarks, lastPen, openEvent, openMatch, pickColour, setPart, setPen, setSlots, showMaps, swapSides, undoLine } from "../../state/alliances.ts";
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

const SHOWS: readonly { readonly value: Show; readonly label: string }[] = [{ value: "time", label: "Heat Map" }, { value: "shots", label: "Shots" }, { value: "trips", label: "Trips" }];

/** Above the field: what to draw with, and at the right what is on it. `views` is the field's 2D and 3D switch, for auto. */
export function FieldBar({ views }: { views: HTMLElement }) {
  const { event, part, show } = useStore(alliances, (s) => s);
  const maps = event !== null && part === "teleop";
  return (
    <div className="field-bar">
      {event && <PenBar />}
      <div className="field-shows">
        {maps ? <Segmented label="What to show" value={show} options={SHOWS} onChange={(v) => alliances.set({ show: v })} /> : <div key="views" ref={(e) => void e?.replaceChildren(views)} />}
        {event && <Segmented label="Part of the match" value={part} options={[{ value: "auto", label: "Auto" }, { value: "teleop", label: "Teleop" }]} onChange={setPart} />}
      </div>
    </div>
  );
}

/** What to draw with: a shape, one of the usual colours or a team's, and what to take back. */
function PenBar() {
  const { lineup, pen, tool, marks, part } = useStore(alliances, (s) => s);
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
      {/* there from the start while drawing, so that the field doesn't move after the first line */}
      {(pen || has("you")) && (
        <div role="group" aria-label="Take back">
          <IconButton label="Undo the last one" disabled={!has("you")} onClick={undoLine} testId="pen-undo">
            <Undo2 size={18} />
          </IconButton>
          <IconButton label="Clear what I drew" disabled={!has("you")} onClick={() => clearMarks("you")} testId="pen-clear">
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

export function EventPick() {
  const { code, events } = useStore(alliances, (s) => s);
  return <SearchSelect inline label="Event" value={code} placeholder="Pick an event" options={events.map((e) => ({ value: e.code, label: e.name, hint: e.code, also: e.fullName }))} onChange={(v) => void openEvent(v)} testId="alliances-event" />;
}

function Event() {
  const { code, event, loading, error, events } = useStore(alliances, (s) => s);
  const size = events.find((e) => e.code === code)?.bytes;
  const megabytes = size === undefined ? "" : `, ${Math.round(size / 1e6)} MB`;
  return (
    <section aria-label="Event">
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

type Played = ReturnType<typeof useAlliances>["played"];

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

/** Fills in all six from a match, found by its number or a team in it. It shows the one whose teams they are. */
function Match({ autos }: { autos: Autos }) {
  const { lineup, matches } = useStore(alliances, (s) => s);
  const teamsOf = (...sides: (readonly string[])[]) => sides.map((t) => [...t].sort().join(" ")).sort().join(" v ");
  const now = teamsOf(...SIDES.map((side) => lineup[side].map((s) => s.team)));
  const options = useMemo(() => matches.map((m) => ({ value: m.match, label: matchName(m.match), hint: `${m.red.join(" ")} v ${m.blue.join(" ")}`, also: `${m.match} q${m.match.slice(2)}` })), [matches]);
  if (matches.length === 0) return null;
  return (
    <div className="alliance-match">
      <SearchSelect inline label="Match" value={matches.find((m) => teamsOf(m.red, m.blue) === now)?.match ?? ""} placeholder="Pick a match" search="Match or team number" options={options} onChange={(v) => openMatch(matches.find((m) => m.match === v)!, (team) => slotFor(team, autos))} testId="match" />
      <IconButton label="Swap sides: we are the other alliance" onClick={swapSides} testId="swap-sides">
        <ArrowLeftRight size={16} />
      </IconButton>
    </div>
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
      <Match autos={autos} />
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
          <p className="hint">From tracked shooting. It picked the winner in 84% of 382 past matches.</p>
        </section>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------ what each does

/** Which auto it runs, from where and when. */
function AutoCells({ side, slot, autos }: { side: Side; slot: Slot; autos: Autos }) {
  const { field } = usePlanProject().project;
  const ran = autos(slot.team);
  const change = (to: Partial<Slot>) => changeSlot(side, slot.team, to);
  if (slot.auto === null || ran.length === 0) return <td colSpan={3} className="hint">No auto seen well enough</td>;
  return (
    <>
      <td className="words">
        <SelectField inline label={`${slot.team}'s auto`} value={slot.auto} options={ran.map((a) => ({ value: a.id, label: autoWords(a, field) }))} onChange={(auto) => change({ auto })} />
      </td>
      <td>
        <Switch label={<span className="sr-only">{slot.team} from the other side</span>} checked={slot.mirrored} onChange={(mirrored) => change({ mirrored })} />
      </td>
      <td>
        <NumberField className="alliance-wait" label={`${slot.team} waits, seconds`} value={slot.wait} min={0} max={MOST_WAIT} step={0.5} onCommit={(wait) => change({ wait })} testId={`wait-${slot.team}`} />
      </td>
    </>
  );
}

/** Trips say how many they are of, and need the room. */
const countsMatches = (show: Show, when: string) => show !== "trips" || when !== "all";

function TeleopCells({ of: { map, of } }: { of: ReturnType<Maps> }) {
  const { show, when } = useStore(alliances, (s) => s);
  return (
    <>
      {teleopFacts(map, show).map((fact, i) => <td key={i} className={FACTS[show][i] === "Usual trip" ? "words" : undefined}>{fact}</td>)}
      {countsMatches(show, when) && <td>{when === "all" ? of : `${map.matches.length} of ${of}`}</td>}
    </>
  );
}

/** A line for each team, of what is on the field: its auto, or its numbers in teleop. */
function Summary({ autos, maps, played }: { autos: Autos; maps: Maps; played: Played }) {
  const { lineup, part, show, when } = useStore(alliances, (s) => s);
  const auto = part === "auto";
  const counted = countsMatches(show, when);
  const heads = auto ? ["Auto", "Flip", "Wait"] : [...FACTS[show], ...(counted ? ["Matches"] : [])];
  const all = SIDES.flatMap((side) => lineup[side].map((s) => maps(s.team)));
  if (all.length === 0) return null;
  const defense = auto || when !== "all" ? [] : all.filter(({ map }) => map.defense.length > 0).map(({ map, of }) => `${map.team} in ${map.defense.length} of ${of}`);
  return (
    <section aria-label="Team summary">
      <div className="alliance-title">
        <h3>Team summary</h3>
        {!auto && <SelectField inline label="Matches" value={when} options={WHENS} onChange={(v) => alliances.set({ when: v })} testId="when" />}
      </div>
      <table className={`alliance-table ${auto ? "auto" : show}`}>
        <thead>
          <tr>
            <th scope="col">Team</th>
            {heads.map((h) => <th key={h} scope="col">{h}</th>)}
          </tr>
        </thead>
        {SIDES.filter((side) => lineup[side].length > 0).map((side) => (
          <tbody key={side} aria-label={TITLES[side]}>
            {auto && (
              <tr className="alliance-sum">
                <td colSpan={4}>
                  <div className="alliance-best">
                    <Title side={side} />
                    {played && <span data-testid={`fuel-${side}`}>{played.fuel[side]} fuel</span>}
                    <Best side={side} teams={lineup[side].map((s) => s.team).join(" ")} autos={autos} />
                  </div>
                </td>
              </tr>
            )}
            {lineup[side].map((slot, i) => (
              <tr key={slot.team} data-testid={`robot-${slot.team}`}>
                <th scope="row">
                  <i style={{ background: colourIn(lineup, side, i) }} />
                  {slot.team}
                </th>
                {auto ? <AutoCells side={side} slot={slot} autos={autos} /> : <TeleopCells of={maps(slot.team)} />}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      {defense.length > 0 && <p data-testid="defense">Likely played defense: {defense.join(", ")}.</p>}
      {auto && played && <p data-testid="alliances-trouble">{played.trouble.length > 0 ? played.trouble.map((t) => <span key={t}>{t}<br /></span>) : "Nobody touches."}</p>}
      <p className="hint">{auto ? "What they ran before, about 0.4 m out. Ask them what they will run." : "What they did before. Fuel is an estimate, and defense a guess from where they drove."}</p>
    </section>
  );
}

/** The set of these teams' autos that scores the most, unless it is the one they have. */
function Best({ side, teams, autos }: { side: Side; teams: string; autos: Autos }) {
  const now = useStore(alliances, (s) => s.lineup[side]);
  const [best] = useMemo(() => bestSets(teams.split(" "), autos), [teams, autos]);
  if (!best || best.slots.every((b) => now.some((s) => s.team === b.team && s.auto === b.auto && s.mirrored === b.mirrored && s.wait === b.wait))) return null;
  return (
    <Button onClick={() => setSlots(side, best.slots)} testId={`best-${side}`}>
      Best that fits: {best.fuel}
    </Button>
  );
}

export function Alliances({ on: { autos, maps, played } }: { on: ReturnType<typeof useAlliances> }) {
  const event = useStore(alliances, (s) => s.event);
  const predicted = useMemo(() => event && predictor(event), [event]);
  return (
    <>
      <Event />
      {autos && maps && predicted && (
        <>
          <Teams autos={autos} predicted={predicted} />
          <Summary autos={autos} maps={maps} played={played} />
        </>
      )}
    </>
  );
}
