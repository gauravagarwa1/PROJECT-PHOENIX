"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, ArrowRight, CheckCircle2, KeyRound, Mail } from "lucide-react";

const forgotSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

type ForgotFormValues = z.infer<typeof forgotSchema>;

export default function ForgotPasswordPage() {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<{
    message: string;
    deliveryMode?: string;
    devResetPath?: string;
  } | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotFormValues>({
    resolver: zodResolver(forgotSchema),
  });

  const onSubmit = async (values: ForgotFormValues) => {
    setErrorMsg(null);
    setResult(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: values.email.trim() }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        deliveryMode?: string;
        devResetPath?: string;
      };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? "Unable to submit password reset request.");
        return;
      }
      setResult({
        message: data.message ?? "Password reset request submitted.",
        deliveryMode: data.deliveryMode,
        devResetPath: data.devResetPath,
      });
    } catch {
      setErrorMsg("Network error while requesting password reset.");
    }
  };

  return (
    <div className="min-h-screen bg-phoenix-soft py-10 px-4 sm:px-6 lg:px-8 flex flex-col justify-center">
      <div className="max-w-lg mx-auto w-full space-y-6">
        <Link
          href="/login"
          className="inline-flex items-center gap-2 text-sm font-semibold text-navy-700 hover:text-phoenix-700"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Sign In
        </Link>

        <div className="rounded-3xl border border-phoenix-200 bg-white p-6 sm:p-8 shadow-card-hover space-y-6">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-phoenix-gradient text-white flex items-center justify-center">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-navy font-display">
                Forgot Your Password?
              </h1>
              <p className="text-xs text-navy-500">
                Enter your registered account email to request a secure 15-minute reset link
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label
                htmlFor="forgot-email"
                className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5"
              >
                Registered Email Address
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-navy-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="forgot-email"
                  type="email"
                  {...register("email")}
                  placeholder="you@institution.edu"
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 pl-10 pr-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
              </div>
              {errors.email && (
                <p className="text-xs text-rose-600 mt-1">{errors.email.message}</p>
              )}
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
                {errorMsg}
              </div>
            )}

            {result && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-2 text-xs text-emerald-900">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{result.message}</p>
                </div>
                {result.devResetPath && (
                  <div className="pt-1">
                    <Link
                      href={result.devResetPath}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800 transition"
                    >
                      Open Reset Password Page
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-phoenix-gradient px-5 py-3 text-sm font-bold text-white shadow-card hover:opacity-95 transition disabled:opacity-60"
            >
              {isSubmitting ? "Submitting Request..." : "Request Password Reset"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="pt-4 border-t border-phoenix-100 flex items-center justify-between text-xs text-navy-600">
            <span>Already have a reset link or token?</span>
            <Link
              href="/reset-password"
              className="font-bold text-phoenix-700 hover:underline"
            >
              Enter Reset Token →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
