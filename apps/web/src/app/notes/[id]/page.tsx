import type { Metadata } from "next";
import Link from "next/link";
import { getMeetingByShareId } from "@/lib/db";
import NotesViewClient from "./NotesViewClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Meeting Notes — MeetNotes",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function NotesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const meeting = await getMeetingByShareId(id);

  if (!meeting) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-bold text-white">Meeting not found</h1>
        <p className="mt-2 text-sm text-slate-400">
          This share link is invalid or has expired.
        </p>
        <Link
          href="/record"
          className="mt-6 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
        >
          Start a New Recording
        </Link>
      </main>
    );
  }

  return <NotesViewClient meeting={meeting} />;
}
