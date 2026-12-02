import { describe, expect, it } from "vitest";
import { demoKey } from "@/app/components/demo";

describe("demo safe mode key for the /agent screening stream", () => {
  it("matches what the agent chat sends for an example patient, independent of key order", () => {
    expect(demoKey("POST", "/api/agent", { patientId: "50", stream: true })).toBe("agentrun:p:50");
    expect(demoKey("POST", "/api/agent", { stream: true, patientId: "50" })).toBe("agentrun:p:50");
  });

  it("keys a typed or document summary by its trimmed text", () => {
    expect(demoKey("POST", "/api/agent", { text: " A 69-year-old man. ", stream: true })).toBe(demoKey("POST", "/api/agent", { text: "A 69-year-old man.", stream: true }));
  });

  it("follow-up re-runs never hit the screening recording", () => {
    expect(demoKey("POST", "/api/agent", { patientId: "50", stream: true, followUp: { nctId: "NCT1" } })).not.toBe("agentrun:p:50");
  });
});
