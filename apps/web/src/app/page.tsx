import Link from "next/link";
import AskClient from "./AskClient";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 py-12 text-center">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
        MeetNotes
      </h1>
      <p className="mt-4 text-lg text-slate-300">
        Open a tab. Start talking. Live transcription with speaker labels and
        instant shareable notes.
      </p>
      <div className="mt-8">
        <Link
          href="/record"
          className="rounded-lg bg-emerald-500 px-6 py-3 font-semibold text-slate-950 transition hover:bg-emerald-400"
        >
          Start Recording
        </Link>
      </div>

      <AskClient />
    </main>
  );
}
