// The game being planned for. To move to a new one, write its file and name it here.

import type { FieldDoc } from "../model/project.ts";
import file from "./2026.json" with { type: "json" };
import { readSeason, type Season } from "./season.ts";

export const SEASON: Season = readSeason(file);

/** The season's facts for a field of its size; null for another, such as a practice space, where none of them hold. */
export const seasonOf = (field: Pick<FieldDoc, "lengthMeters" | "widthMeters">): Season | null =>
  Math.abs(field.lengthMeters - SEASON.lengthMeters) < 0.06 && Math.abs(field.widthMeters - SEASON.widthMeters) < 0.06 ? SEASON : null;
