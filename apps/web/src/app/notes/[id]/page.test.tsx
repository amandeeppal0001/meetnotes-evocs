import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import NotesPage, { metadata } from "./page";
import {
  resetMemoryDbForTests,
  saveMeeting,
  updateMeetingNotes,
} from "@/lib/db";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

describe("/notes/[id] page", () => {
  beforeEach(() => {
    resetMemoryDbForTests();
  });

  it("sets noindex robots metadata", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("renders a not-found state when shareId does not exist", async () => {
    const element = await NotesPage({
      params: Promise.resolve({ id: "missing123" }),
    });
    const html = renderToStaticMarkup(element);
    expect(html).toContain("Meeting not found");
  });

  it("renders read-only notes and transcript without edit or delete controls", async () => {
    const saved = await saveMeeting({
      title: "Launch Sync",
      language: "en",
      speakers: { "0": "Alice" },
      highlights: [],
      transcript: [
        {
          id: "l1",
          text: "Ship on Friday.",
          speaker: 0,
          startMs: 5_000,
          endMs: 8_000,
          isFinal: true,
        },
      ],
    });
    await updateMeetingNotes(saved.share_id, {
      summary: "Aligned on Friday launch.",
      decisions: ["Ship on Friday"],
      action_items: [{ task: "Deploy", owner: "Alice", due: "Friday" }],
    });

    const element = await NotesPage({
      params: Promise.resolve({ id: saved.share_id }),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toContain("Read-only");
    expect(html).toContain("Aligned on Friday launch.");
    expect(html).toContain("Ship on Friday");
    expect(html).toContain("00:05");
    expect(html).toContain("Alice");
    expect(html).not.toContain("Start Recording");
    expect(html).not.toContain("Stop Recording");
  });
});
