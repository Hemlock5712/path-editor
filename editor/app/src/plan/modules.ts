// Swerve modules teams buy, and the drive ratios each is sold with: read from the makers' own tables (`source`), 2026-12-26.
// Their published free speeds agree with these ratios and wheels (test/gearing.test.ts).

export interface Gear {
  /** What the maker calls it. */
  readonly name: string;
  readonly ratio: number;
  readonly wheelInches: number;
}

export interface SwerveModule {
  readonly id: string;
  readonly name: string;
  readonly gears: readonly Gear[];
  readonly source: string;
}

const gears = (wheelInches: number, ratios: Readonly<Record<string, number>>): Gear[] => Object.entries(ratios).map(([name, ratio]) => ({ name, ratio, wheelInches }));

const WCP = "https://docs.wcproducts.com/welcome/gearboxes";
const ANDYMARK = "https://andymark.com/products";

export const MODULES = [
  { id: "mk5n", name: "SDS MK5n", source: `${ANDYMARK}/sds-mk5n-swerve-module`, gears: gears(4, { R1: 7.03, R2: 6.03, R3: 5.27 }) },
  { id: "mk5i", name: "SDS MK5i", source: `${ANDYMARK}/sds-mk5i-swerve-module`, gears: gears(4, { R1: 7.03, R2: 6.03, R3: 5.27 }) },
  { id: "mk4n", name: "SDS MK4n", source: `${ANDYMARK}/mk4n-swerve-modules`, gears: gears(4, { "L1+": 7.13, "L2+": 5.9, "L3+": 5.36 }) },
  // the + ones with the 16T pinion kit, which the ratio kits' page says fits
  { id: "mk4i", name: "SDS MK4i", source: `${ANDYMARK}/sds-gear-ratio-kits`, gears: gears(4, { L1: 8.14, "L1+": 7.13, L2: 6.75, L3: 6.12, "L2+": 5.9, "L3+": 5.36 }) },
  { id: "mk4", name: "SDS MK4", source: `${ANDYMARK}/sds-gear-ratio-kits`, gears: gears(4, { L1: 8.14, L2: 6.75, L3: 6.12, L4: 5.14 }) },
  {
    id: "x2",
    name: "WCP Swerve X2",
    source: `${WCP}/wcp-swerve-x2/general-info/ratio-options`,
    gears: gears(4, { "X1 10t": 7.67, "X1 11t": 6.98, "X2 10t": 6.82, "X3 10t": 6.48, "X1 12t": 6.39, "X2 11t": 6.2, "X3 11t": 5.89, "X2 12t": 5.68, "X4 10t": 5.67, "X3 12t": 5.4, "X4 11t": 5.15, "X4 12t": 4.73 }),
  },
  {
    id: "x2s",
    name: "WCP Swerve X2S",
    source: `${WCP}/wcp-swerve-x2s/general-info/ratio-options`,
    gears: gears(3.5, { "X1 15t": 6, "X1 16t": 5.63, "X1 17t": 5.29, "X2 17t": 4.94, "X2 18t": 4.67, "X2 19t": 4.42, "X3 19t": 4.11, "X3 20t": 3.9, "X3 21t": 3.71 }),
  },
  {
    id: "x",
    name: "WCP Swerve X",
    source: `${WCP}/wcp-swerve-x/general-info/ratio-options`,
    gears: gears(4, { "X1 10t": 7.85, "X1 11t": 7.13, "X2 10t": 6.56, "X1 12t": 6.54, "X2 11t": 5.96, "X2 12t": 5.46, "X3 12t": 5.14, "X3 13t": 4.75, "X3 14t": 4.41 }),
  },
  { id: "xs", name: "WCP Swerve XS", source: `${WCP}/wcp-swerve-xs/general-info/ratio-options`, gears: gears(3, { "X1 12t": 6, "X1 13t": 5.54, "X1 14t": 5.14, "X2 14t": 4.71, "X2 15t": 4.4, "X2 16t": 4.13 }) },
  {
    id: "maxswerve",
    name: "REV MAXSwerve 3 in",
    source: "https://revrobotics.com/rev-21-3008",
    gears: gears(3, { Low: 5.5, Medium: 5.08, High: 4.71, "Extra high 1": 4.5, "Extra high 2": 4.29, "Extra high 3": 4, "Extra high 4": 3.75, "Extra high 5": 3.56 }),
  },
] as const satisfies readonly SwerveModule[];

export type ModuleId = (typeof MODULES)[number]["id"];
export const MODULE_IDS = MODULES.map((m) => m.id) as unknown as readonly [ModuleId, ...ModuleId[]];
export const moduleById = (id: string): SwerveModule | undefined => MODULES.find((m) => m.id === id);
