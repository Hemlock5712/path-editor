// The box a command's or an event's name is typed in, wherever that is: it suggests the names the project has, takes a
// slip in capitals or spaces as the name that is there, and asks about a likely misspelling before using it.

import { matchName, type NameMatch } from "../model/names.ts";
import { notify } from "../state/editor.ts";
import { TextField } from "./controls.tsx";

/** matchName, saying so when what was typed isn't what is used. */
export function checkName(names: readonly string[], typed: string, current?: string): NameMatch {
  const match = matchName(names, typed, current);
  if ("use" in match && match.use !== typed.trim()) notify(`Used ${match.use}, the name this project already has.`);
  return match;
}

export function NameField({ label, value, names, onCommit, testId, placeholder, autoFocus, enterOnly }: {
  label: string;
  value: string;
  /** The names used elsewhere in the project. */
  names: readonly string[];
  onCommit: (name: string) => void;
  testId: string;
  placeholder?: string;
  autoFocus?: boolean;
  enterOnly?: boolean;
}) {
  return <TextField label={label} value={value} options={names} check={(typed) => checkName(names, typed, value)} onCommit={onCommit} testId={testId} placeholder={placeholder} autoFocus={autoFocus} enterOnly={enterOnly} />;
}
