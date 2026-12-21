import { describe, expect, it } from "vitest";
import type { Idea } from "../src/shared/api";
import type { Course } from "../src/shared/rules";
import { brusselsParts, formatWhen, fromBrussels } from "../src/client/lib/dates";
import { ideasByCourse, stillOpenSentence } from "../src/client/lib/party";

let seq = 0;
function idea(course: Course, cooks: string[] = []): Idea {
  seq++;
  return {
    id: `i${seq}`,
    name: `Dish ${seq}`,
    course,
    note: null,
    suggestedBy: { id: "p1", name: "Anna" },
    cooks: cooks.map((id) => ({ id, name: id })),
    createdAt: seq,
  };
}

describe("still open sentence", () => {
  it("counts ideas without a cook and names empty courses", () => {
    const ideas = [idea("main", ["a"]), idea("main"), idea("side", ["b"]), idea("dessert"), idea("dessert", ["a"]), idea("drinks", ["c"])];
    expect(stillOpenSentence(ideas)).toBe("Still open: 2 ideas need a cook, and there is no starter yet.");
  });

  it("uses the singular for one idea", () => {
    const ideas = ["starter", "main", "side", "dessert", "drinks"].map((c) => idea(c as Course, ["a"]));
    ideas.push(idea("main"));
    expect(stillOpenSentence(ideas)).toBe("Still open: 1 idea needs a cook.");
  });

  it("lists several empty courses, but never other", () => {
    const ideas = [idea("main", ["a"]), idea("dessert", ["a"]), idea("drinks", ["a"])];
    expect(stillOpenSentence(ideas)).toBe("Still open: there is no starter or side yet.");
    expect(stillOpenSentence([])).toBe("Still open: there is no starter, main, side, dessert or drinks yet.");
  });

  it("says when nothing is open", () => {
    const ideas = ["starter", "main", "side", "dessert", "drinks"].map((c) => idea(c as Course, ["a"]));
    expect(stillOpenSentence(ideas)).toBe("Every idea has a cook, and every course has a dish.");
  });
});

describe("ideas by course", () => {
  it("returns every course in the fixed order, also when empty", () => {
    const grouped = ideasByCourse([idea("other"), idea("starter")]);
    expect(grouped.map(([course]) => course)).toEqual(["starter", "main", "side", "dessert", "drinks", "other"]);
    expect(grouped[1]?.[1]).toEqual([]);
  });
});

describe("Brussels times", () => {
  it("converts winter and summer times to UTC", () => {
    expect(fromBrussels("2026-12-25", "18:00")).toBe(Date.UTC(2026, 11, 25, 17, 0));
    expect(fromBrussels("2026-07-01", "12:30")).toBe(Date.UTC(2026, 6, 1, 10, 30));
  });

  it("round-trips through the form fields", () => {
    const ms = Date.UTC(2026, 2, 29, 9, 15);
    const { date, time } = brusselsParts(ms);
    expect(fromBrussels(date, time)).toBe(ms);
  });

  it("rejects invalid input", () => {
    expect(fromBrussels("", "18:00")).toBeNull();
    expect(fromBrussels("2026-02-30", "18:00")).toBeNull();
    expect(fromBrussels("2026-12-25", "25:00")).toBeNull();
  });

  it("formats with the year only when it differs", () => {
    const christmas = Date.UTC(2026, 11, 25, 17, 0);
    expect(formatWhen(christmas, Date.UTC(2026, 11, 1))).toBe("Friday 25 December at 18:00");
    expect(formatWhen(christmas, Date.UTC(2025, 11, 1))).toBe("Friday 25 December 2026 at 18:00");
  });
});
