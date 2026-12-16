import { describe, expect, it } from "vitest";
import { FaceDriver, moodFor, visemeAt } from "../src/doors/live/face";
import { decodeAudio, encodeAudio, parseClientMessage } from "../src/server/protocol";

describe("face driver", () => {
  it("maps letters and digraphs to visemes", () => {
    expect(visemeAt([..."map"], 0)).toBe("PP");
    expect(visemeAt([..."map"], 1)).toBe("aa");
    expect(visemeAt([..."the"], 0)).toBe("TH");
    expect(visemeAt([..."the"], 1)).toBe("TH");
    expect(visemeAt([..."a b"], 1)).toBe("sil");
  });

  it("opens the mouth only while he is speaking and audible", () => {
    const d = new FaceDriver(() => 0.5);
    const quiet = d.step({ viseme: "aa", level: 0, visitorLevel: 0, stage: "speaking", gaze: null, mood: "happy" }, 0.1);
    expect(quiet.visemes.aa).toBeLessThan(0.01);
    let s = quiet;
    for (let i = 0; i < 5; i += 1) s = d.step({ viseme: "aa", level: 0.5, visitorLevel: 0, stage: "speaking", gaze: null, mood: "happy" }, 0.03);
    expect(s.visemes.aa).toBeGreaterThan(0.5);
    expect(s.jaw).toBeGreaterThan(0.3);
  });

  it("looks thoughtful while drafting and attentive while the visitor talks", () => {
    const d = new FaceDriver(() => 0.5);
    expect(d.step({ viseme: null, level: 0, visitorLevel: 0, stage: "thinking", gaze: null, mood: "happy" }, 0.016).emotion).toBe("thinking");
    expect(d.step({ viseme: null, level: 0, visitorLevel: 0.4, stage: "hearing", gaze: null, mood: "happy" }, 0.016).emotion).toBe("listening");
  });

  it("chooses moods from the kind of line, not from the model", () => {
    expect(moodFor("claim", "He built it.")).toBe("confident");
    expect(moodFor("fallback", "Sorry.")).toBe("sheepish");
    expect(moodFor("say", "Ha, fair.")).toBe("amused");
  });
});

describe("wire protocol", () => {
  it("round-trips audio frames with their turn number", () => {
    const frame = encodeAudio(7, new Uint8Array([1, 0, 2, 0]));
    const decoded = decodeAudio(frame.buffer as ArrayBuffer);
    expect(decoded?.turn).toBe(7);
    expect(Array.from(decoded?.pcm ?? [])).toEqual([1, 2]);
  });

  it("rejects malformed client messages", () => {
    expect(parseClientMessage("{")).toBeNull();
    expect(parseClientMessage('{"type":"barge","turn":-1,"heardChars":3}')).toBeNull();
    expect(parseClientMessage('{"type":"text","text":"  "}')).toBeNull();
    expect(parseClientMessage('{"type":"text","text":"hi"}')).toEqual({ type: "text", text: "hi" });
  });
});
