// Which robot Review connects to, picked from a list so that only a team number or an unusual address is ever typed.

import { robotAddress } from "./client.ts";

export type TargetKind = "simulation" | "team" | "usb" | "mdns" | "other";

export interface Target {
  readonly kind: TargetKind;
  /** Kept while another kind is picked, so coming back needs no typing. */
  readonly team: string;
  readonly other: string;
}

export const DEFAULT_TARGET: Target = { kind: "simulation", team: "5712", other: "" };

export const TARGETS: readonly { readonly value: TargetKind; readonly label: string }[] = [
  { value: "simulation", label: "Simulation (localhost)" },
  { value: "team", label: "Team number" },
  { value: "usb", label: "SystemCore USB" },
  { value: "mdns", label: "robot.local" },
  { value: "other", label: "Other address" },
];

/** SystemCore's own address over USB, which depends on this computer (WPILib 2027's network troubleshooting page). */
export function usbAddress(userAgent: string = navigator.userAgent): string {
  return /Windows/.test(userAgent) ? "172.28.0.1" : "172.29.0.1";
}

export function targetHost(target: Target, userAgent?: string): string {
  switch (target.kind) {
    case "simulation":
      return "localhost";
    case "team":
      return robotAddress(target.team);
    case "usb":
      return usbAddress(userAgent);
    case "mdns":
      return "robot.local";
    case "other":
      return target.other.trim();
  }
}

/** What is wrong with a team number, or null. 10.TE.AM.2 holds up to 25599. */
export function teamProblem(team: string): string | null {
  return /^\d{1,5}$/.test(team) && Number(team) >= 1 && Number(team) <= 25599 ? null : "A team number is 1 to 25599";
}

/** The choice that means what was typed before there was a list. */
export function targetFromAddress(address: string): Target {
  const a = address.trim();
  if (a === "" || a.toLowerCase() === "localhost") return DEFAULT_TARGET;
  if (a.toLowerCase() === "robot.local") return { ...DEFAULT_TARGET, kind: "mdns" };
  if (teamProblem(a) === null) return { ...DEFAULT_TARGET, kind: "team", team: a };
  return { ...DEFAULT_TARGET, kind: "other", other: a };
}
