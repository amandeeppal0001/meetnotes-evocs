"use client";

import { useState } from "react";

export default function AskClient() {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length < 2) return;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
      });
      const data = (await res.json()) as { answer?: string; message?: string };
      if (!res.ok || !data.answer) {
        throw new Error(data.message ?? "Failed to get answer.");
      }
      setAnswer(data.answer);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not query past meetings."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="mt-12 w-full rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-left">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
        Ask Past Meetings
      </h2>
      <p className="mt-1 text-xs text-slate-400">
        Query decisions and details from your recent recordings.
      </p>

      <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
        <input
          id="ask-question"
          name="question"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder='e.g. "What did we decide on pricing?"'
          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 2}
          className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 transition hover:bg-slate-700 disabled:opacity-50"
        >
          {loading ? "Asking..." : "Ask"}
        </button>
      </form>

      {error && <p className="mt-3 text-xs text-rose-300">{error}</p>}
      {answer && (
        <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950 p-3 text-sm text-slate-200">
          {answer}
        </div>
      )}
    </section>
  );
}
