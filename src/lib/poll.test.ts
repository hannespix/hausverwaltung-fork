import { describe, expect, it } from "vitest";
import { evaluatePoll, pollStuck, suggestSlots } from "./poll";
import { pollToken, verifyPollToken } from "./poll-token";

const d = (s: string) => new Date(`${s}:00Z`);

describe("Terminabstimmung", () => {
  it("schlägt nur Werktage vor (Weihnachten und Wochenende entfallen)", () => {
    expect(suggestSlots(d("2026-12-23T18:00"))).toEqual(["2026-12-28T09:00", "2026-12-29T13:00", "2026-12-30T16:00"]);
  });
  it("bester Termin: alle Wichtigen können", () => {
    const slot = (id: string, start: string, yes: string[], no: string[]) => ({ id, start: d(start), answers: [...yes.map((participantId) => ({ participantId, yes: true })), ...no.map((participantId) => ({ participantId, yes: false }))] });
    const people = [{ id: "m", required: true, answeredAt: d("2027-01-01T00:00") }, { id: "h", required: true, answeredAt: d("2027-01-01T00:00") }, { id: "e", required: false, answeredAt: null }];
    const r = evaluatePoll([slot("s1", "2027-01-05T09:00", ["m"], ["h"]), slot("s2", "2027-01-06T09:00", ["m", "h"], [])], people);
    expect(r[0]).toMatchObject({ id: "s2", fits: true, yes: 2, open: 1 });
    expect(r[1]).toMatchObject({ id: "s1", fits: false, requiredNo: 1 });
    expect(pollStuck(r, people)).toBe(false);
    const all = people.map((p) => ({ ...p, answeredAt: d("2027-01-01T00:00") }));
    expect(pollStuck(evaluatePoll([slot("s1", "2027-01-05T09:00", ["m"], ["h", "e"])], all), all)).toBe(true);
  });
  it("ohne Teilnehmer passt nichts von selbst", () => {
    expect(evaluatePoll([{ id: "s", start: d("2027-01-05T09:00"), answers: [] }], [])[0].fits).toBe(false);
  });
  it("Link ist signiert und lässt sich nicht auf andere übertragen", () => {
    const t = pollToken("abc");
    expect(verifyPollToken(t)).toBe("abc");
    expect(verifyPollToken(t.replace("abc", "abd"))).toBeNull();
    expect(verifyPollToken(`${t}x`)).toBeNull();
    expect(verifyPollToken("abc")).toBeNull();
    expect(verifyPollToken("")).toBeNull();
  });
});
