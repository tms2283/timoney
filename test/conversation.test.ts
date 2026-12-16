import { describe, expect, it } from "vitest";
import { liveLines, MemoryStore, ScriptedMind, ScriptedStreamMind } from "../src/adapters/scripted";
import { newSession } from "../src/core/index";
import { Conversation, sameWords } from "../src/server/conversation";
import type { SttListener, TtsListener, TtsPort } from "../src/server/ports";
import type { ServerMessage } from "../src/server/protocol";
import { character, ledgerWith, rulebook } from "./helpers";

class FakeTts implements TtsPort {
  readonly said: Array<[string, string]> = [];
  readonly cancelled: string[] = [];
  readonly ended: string[] = [];
  constructor(readonly listener: TtsListener) {}
  say(contextId: string, text: string): void {
    this.said.push([contextId, text]);
  }
  end(contextId: string): void {
    this.ended.push(contextId);
  }
  cancel(contextId: string): void {
    this.cancelled.push(contextId);
  }
  close(): void {}
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 50; i += 1) await new Promise((r) => setTimeout(r, 0));
};

function setup(script: Array<string | Error>, chunk = 1000) {
  const stream = new ScriptedStreamMind(script, chunk);
  const sent: ServerMessage[] = [];
  const audio: number[] = [];
  let tts: FakeTts | null = null;
  let ears: SttListener | null = null;
  let t = 1000;
  const convo = new Conversation({
    engine: { mind: new ScriptedMind([]), streamMind: stream, store: new MemoryStore(), ledger: ledgerWith(), rulebook, character, now: () => new Date(t), newId: () => "gap-1", timeZone: "UTC" },
    session: newSession({ door: "company-site", register: "house", check: "rules", opened: true }),
    tts: (listener) => (tts = new FakeTts(listener)),
    stt: (listener) => {
      ears = listener;
      return { write: () => {}, close: () => {} };
    },
    send: (m) => sent.push(m),
    sendAudio: (turn) => audio.push(turn),
    clock: () => (t += 5),
  });
  return { convo, stream, sent, audio, tts: () => tts as unknown as FakeTts, ears: () => ears as unknown as SttListener };
}

const REPLY = liveLines([
  { t: "say", text: "Okay, love that question." },
  { t: "claim", fact: "project-audit-platform", text: "He built an audit platform run by 14 agents, with 755 automated tests." },
]);

describe("conversation", () => {
  it("opens with the fixed disclosure line, voiced at once", () => {
    const { convo, tts, sent } = setup([]);
    convo.open();
    expect(tts().said[0]?.[1]).toBe(rulebook.lines.disclosure);
    expect(sent.some((m) => m.type === "part")).toBe(true);
  });

  it("drafts on an eager end, holds the parts, and voices them on the real end", async () => {
    const { tts, ears, stream, sent } = setup([REPLY]);
    ears().onEager("What has Tim built");
    await flush();
    expect(stream.calls.length).toBe(1);
    expect(tts().said.length).toBe(0);
    ears().onEnd("What has Tim built?");
    await flush();
    const said = tts().said.map(([, text]) => text);
    expect(said[0]).toBe("Okay, love that question.");
    expect(said[1]).toContain("755 automated tests");
    expect(said[2]).toBe(rulebook.lines.draftNote);
    expect(stream.calls.length).toBe(1);
    tts().listener.onAudio("t1", { audio: new Uint8Array(8), alignment: { chars: ["O"], startMs: [0], durMs: [40] } });
    expect(sent.some((m) => m.type === "align")).toBe(true);
    const metrics = sent.find((m) => m.type === "metrics");
    expect(metrics).toMatchObject({ speculative: true });
    expect(sent.some((m) => m.type === "receipt")).toBe(true);
  });

  it("throws away the speculative draft if the visitor keeps talking", async () => {
    const { convo, tts, ears, stream } = setup([REPLY, REPLY]);
    ears().onEager("What has Tim");
    await flush();
    ears().onResumed();
    ears().onEnd("What has Tim built for banks?");
    await flush();
    expect(stream.calls.length).toBe(2);
    expect(stream.calls[1]?.user).toContain("for banks");
    // Only the second draft was voiced: two parts and the draft note.
    expect(tts().said.length).toBe(3);
    expect(convo.state.turns.map((t) => t.visitor)).toEqual(["What has Tim built for banks?"]);
  });

  it("redrafts when the final words differ from the eager ones", async () => {
    const { ears, stream } = setup([REPLY, REPLY]);
    ears().onEager("Show me");
    await flush();
    ears().onEnd("Show me the tests");
    await flush();
    expect(stream.calls.length).toBe(2);
  });

  it("barge-in: cancels the voice, stops the client and keeps only what was heard", async () => {
    const { convo, tts, sent } = setup([REPLY]);
    convo.hearText("What has Tim built?");
    await flush();
    const turn = (sent.find((m) => m.type === "part") as { turn: number }).turn;
    // The visitor hears the first part only. The audio for part two never finished.
    convo.barge(turn, 3);
    expect(sent.some((m) => m.type === "stop" && m.turn === turn)).toBe(true);
    expect(tts().cancelled).toContain(`t${turn}`);
    await flush();
  });

  it("a typed message interrupts a reply that is still playing", async () => {
    const { convo, tts } = setup([REPLY, REPLY]);
    convo.hearText("first");
    await flush();
    convo.hearText("second");
    await flush();
    expect(tts().cancelled.length).toBe(1);
    expect(convo.state.turns.map((t) => t.visitor)).toEqual(["first", "second"]);
  });

  it("matches words, not punctuation", () => {
    expect(sameWords("What has Tim built", "what has tim built?")).toBe(true);
    expect(sameWords("Show me", "Show me the tests")).toBe(false);
  });
});
