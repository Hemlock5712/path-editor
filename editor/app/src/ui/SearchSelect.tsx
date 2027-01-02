// A drop-down with a box to search it: for lists too long to look through, such as events and teams.

import { ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Portal, useDismiss, usePopoverPosition } from "./controls.tsx";

export interface SearchOption {
  readonly value: string;
  readonly label: string;
  /** Beside the label, smaller; found by it too. */
  readonly hint?: string;
  /** More words it is found by. */
  readonly also?: string;
}

interface SearchSelectProps {
  readonly label: string;
  /** The one picked; "" shows the placeholder. */
  readonly value: string;
  readonly placeholder: string;
  readonly options: readonly SearchOption[];
  readonly onChange: (value: string) => void;
  /** Hide the label above (it still names the control). */
  readonly inline?: boolean;
  /** What to type, shown in the empty search box. */
  readonly search?: string;
  readonly testId?: string;
}

/** Every word typed is somewhere in it. */
function found({ value, label, hint = "", also = "" }: SearchOption, typed: string): boolean {
  const all = `${value} ${label} ${hint} ${also}`.toLowerCase();
  return typed.toLowerCase().split(/\s+/).every((word) => all.includes(word));
}

export function SearchSelect({ label, value, placeholder, options, onChange, inline, search = "Search", testId }: SearchSelectProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const style = usePopoverPosition(button, open);
  useDismiss(open, () => setOpen(false), button, box);
  /** First those with each word typed as a whole one of their label ("12" is Qual 12, before a match of team 12 and then of 1241). */
  const begins = ({ label, hint = "", also = "" }: SearchOption) => {
    const now = typed.trim().toLowerCase();
    const whole = (words: string) => now !== "" && now.split(/\s+/).every((w) => words.toLowerCase().split(/\s+/).includes(w));
    return whole(label) ? 3 : whole(`${label} ${hint} ${also}`) ? 2 : Number(label.toLowerCase().startsWith(now));
  };
  const shown = open ? options.filter((o) => found(o, typed)).sort((a, b) => begins(b) - begins(a)) : [];
  // (void: some browsers answer with a promise, which React would take for the clean-up)
  useEffect(() => void list.current?.children[active]?.scrollIntoView({ block: "nearest" }), [active, open]);

  const show = () => {
    setTyped("");
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const pick = (o: SearchOption | undefined) => {
    if (!o) return;
    setOpen(false);
    button.current?.focus();
    if (o.value !== value) onChange(o.value);
  };

  return (
    <div className="field">
      <span className={inline ? "sr-only" : "field-label"} id={`${id}-label`}>
        {label}
      </span>
      <button ref={button} type="button" className="select-btn" aria-haspopup="dialog" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} data-value={value} data-testid={testId} onClick={() => (open ? setOpen(false) : show())}>
        <span className={value ? "value" : "value hint"} id={`${id}-value`}>
          {value ? (options.find((o) => o.value === value)?.label ?? value) : placeholder}
        </span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <Portal>
          <div ref={box} className="popover search-select" style={{ ...style, width: style.minWidth }} role="dialog" aria-label={label}>
            <label className="search-box">
              <Search size={14} aria-hidden="true" />
              <input
                autoFocus
                role="combobox"
                aria-label={`Search: ${label}`}
                aria-expanded
                aria-controls={`${id}-list`}
                aria-activedescendant={shown.length > 0 ? `${id}-o${active}` : undefined}
                autoComplete="off"
                spellCheck={false}
                value={typed}
                placeholder={search}
                data-testid={testId && `${testId}-search`}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setActive(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") pick(shown[active]);
                  else if (e.key === "Tab") setOpen(false);
                  else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && shown.length > 0) setActive((active + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
                  else return;
                  if (e.key !== "Tab") e.preventDefault();
                }}
              />
            </label>
            <ul ref={list} id={`${id}-list`} role="listbox" aria-labelledby={`${id}-label`}>
              {shown.map((o, i) => (
                <li key={o.value} id={`${id}-o${i}`} role="option" aria-selected={o.value === value} className={i === active ? "option active" : "option"} onPointerEnter={() => setActive(i)} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
                  <span className="value">{o.label}</span>
                  {o.hint && <span className="hint">{o.hint}</span>}
                </li>
              ))}
            </ul>
            {shown.length === 0 && <p className="hint">{options.length === 0 ? "Nothing to pick from yet" : "Nothing found"}</p>}
          </div>
        </Portal>
      )}
    </div>
  );
}
