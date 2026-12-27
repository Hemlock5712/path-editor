import { describe, expect, it } from "vitest";
import { matchName } from "../src/model/names.ts";

const names = ["intake", "shoot", "spinUp", "closeA", "arm1", "score L"];

describe("a typed command or event name", () => {
  it.each(["intake", "Intake", "intake ", " INTAKE", "in take", "in-take", "in_take"])("%j is intake", (typed) => {
    expect(matchName(names, typed)).toEqual({ use: "intake" });
  });

  it.each([
    ["intkae", "intake"],
    ["intak", "intake"],
    ["inntake", "intake"],
    ["Intaek", "intake"],
    ["shoto", "shoot"],
    ["shoots", "shoot"],
    ["spinup", "spinUp"],
    ["spnUp", "spinUp"],
  ])("%j asks about, or is, %s", (typed, meant) => {
    const match = matchName(names, typed);
    expect("ask" in match ? match.ask : match.use).toBe(meant);
  });

  it.each(["intakeDown", "climb", "stow", "closeB", "arm2", "aim", "score R", "shoot2"])("%j is a new name", (typed) => {
    expect(matchName(names, typed)).toEqual({ use: typed });
  });

  it("is tidied when new", () => expect(matchName(names, "  eject   all ")).toEqual({ use: "eject all" }));

  it("can be corrected: the old spelling is never suggested back", () => {
    expect(matchName(["shoto", "climb"], "shoot", "shoto")).toEqual({ use: "shoot" });
    expect(matchName(["climb"], "Climb", "climb")).toEqual({ use: "climb" }); // others still use it
    expect(matchName([], "Climb", "climb")).toEqual({ use: "Climb" }); // nothing else does
  });

  it("takes the exact name when a project already has two alike", () => {
    expect(matchName(["Intake", "intake"], "intake")).toEqual({ use: "intake" });
  });
});
