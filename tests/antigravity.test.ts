import { describe, expect, it } from "vitest";
import { parseAntigravityOutput } from "../electron/core/antigravity";

describe("parseAntigravityOutput", () => {
  it("parses the real agy usage --json nested groups schema", () => {
    const sample = JSON.stringify({
      conversation_id: "",
      status: "SUCCESS",
      response: "Gemini Models\tWeekly Limit Remaining\t45%\t2026-12-29T10:04:32Z\n",
      command: {
        name: "usage",
        data: {
          description: "Within each group, models share a weekly limit and a 5-hour limit.",
          groups: [
            {
              name: "Gemini Models",
              description: "Models within this group: Gemini Neon, Gemini Carbon",
              buckets: [
                {
                  id: "gemini-weekly",
                  name: "Weekly Limit Remaining",
                  window: "weekly",
                  remaining_fraction: 0.451,
                  reset_time: "2026-12-29T10:04:32Z"
                },
                {
                  id: "gemini-5h",
                  name: "Five Hour Limit Remaining",
                  window: "5h",
                  remaining_fraction: 0.331,
                  reset_time: "2026-12-28T14:08:02Z"
                }
              ]
            },
            {
              name: "Claude and GPT models",
              description: "Third-party models",
              buckets: [
                { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1 },
                { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1 }
              ]
            }
          ]
        }
      }
    });

    const snapshot = parseAntigravityOutput(sample);
    expect(snapshot.status).toBe("connected");
    expect(snapshot.groups).toHaveLength(2);
    expect(snapshot.groups[0].name).toBe("Gemini");
    expect(snapshot.groups[0].description).toBeNull();
    expect(snapshot.groups[0].buckets[0].remainingPercent).toBeCloseTo(45.1, 1);
    expect(snapshot.groups[0].buckets[1].window).toBe("5h");
    expect(snapshot.groups[1].name).toBe("Claude / GPT");
    expect(snapshot.groups[1].buckets[0].remainingPercent).toBe(100);
  });

  it("detects signed-out output", () => {
    const snapshot = parseAntigravityOutput("", "Error: Please sign in to view account usage.");
    expect(snapshot.status).toBe("signedOut");
  });

  it("falls back to plain tabular text", () => {
    const text = `
Quota:
Gemini Models          Weekly Limit Remaining     45%   2026-12-29 11:04 CET
Gemini Models          Five Hour Limit Remaining  33%   2026-12-28 15:08 CET
Claude and GPT models  Weekly Limit Remaining     100%
`;
    const snapshot = parseAntigravityOutput(text);
    expect(snapshot.status).toBe("connected");
    expect(snapshot.groups).toHaveLength(2);
    expect(snapshot.groups[0].name).toBe("Gemini");
    expect(snapshot.groups[1].name).toBe("Claude / GPT");
    expect(snapshot.groups[0].buckets[0].remainingPercent).toBe(45);
    expect(snapshot.groups[0].buckets[1].remainingPercent).toBe(33);
  });
});
