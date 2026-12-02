import { describe, expect, it } from "vitest";
import { POST } from "./route";

const post = (body: unknown) => POST(new Request("http://x/api/intake", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/intake input validation", () => {
  it("rejects no pages and more than 5 pages", async () => {
    expect((await post({ images: [] })).status).toBe(400);
    expect((await post({ images: Array(6).fill("data:image/png;base64,AAAA") })).status).toBe(400);
  });
  it("rejects non-image data URLs", async () => {
    expect((await post({ images: ["data:application/pdf;base64,AAAA"] })).status).toBe(400);
    expect((await post({ images: ["https://example.com/a.png"] })).status).toBe(400);
  });
});
