"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

export default function VerifyEmailPage() {
  const [status, setStatus] = useState<"verifying" | "success" | "error">("verifying");
  const [message, setMessage] = useState("Verifying your email address...");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setStatus("error");
      setMessage("This verification link is missing its token.");
      return;
    }
    let active = true;
    void fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }).then(async (response) => {
      const data = await response.json() as { ok?: boolean; message?: string; error?: string };
      if (!active) return;
      if (!response.ok || !data.ok) {
        setStatus("error");
        setMessage(data.error ?? "Unable to verify this email address.");
        return;
      }
      setStatus("success");
      setMessage(data.message ?? "Your email address has been verified.");
    }).catch(() => {
      if (!active) return;
      setStatus("error");
      setMessage("Network error. Please try again.");
    });
    return () => { active = false; };
  }, []);

  return (
    <main className="min-h-screen bg-phoenix-soft flex items-center justify-center px-4 py-12">
      <section className="w-full max-w-md rounded-3xl border border-phoenix-200 bg-white p-8 text-center shadow-card space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-phoenix-100 text-phoenix-700 text-xl">
          {status === "verifying" ? "…" : status === "success" ? "✓" : "!"}
        </div>
        <h1 className="text-2xl font-extrabold text-navy">Email verification</h1>
        <p role="status" className="text-sm text-navy-700">{message}</p>
        {status !== "verifying" && (
          <Link href="/login" className="inline-flex rounded-xl bg-phoenix-gradient px-5 py-3 text-sm font-bold text-white">
            Continue to Sign In
          </Link>
        )}
      </section>
    </main>
  );
}
