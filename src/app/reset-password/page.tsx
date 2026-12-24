"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, ArrowRight, CheckCircle2, Lock } from "lucide-react";

const resetSchema = z
  .object({
    token: z.string().trim().min(32, "Enter the valid reset token from your reset link"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(/[A-Z]/, "Include at least one uppercase letter")
      .regex(/[a-z]/, "Include at least one lowercase letter")
      .regex(/[0-9]/, "Include at least one number"),
    confirmPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

type ResetFormValues = z.infer<typeof resetSchema>;

export default function ResetPasswordPage() {
  const [hasUrlToken, setHasUrlToken] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ResetFormValues>({
    resolver: zodResolver(resetSchema),
    defaultValues: { token: "", password: "", confirmPassword: "" },
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tokenParam = new URLSearchParams(window.location.search).get("token")?.trim();
    if (tokenParam) {
      setValue("token", tokenParam);
      setHasUrlToken(true);
    }
  }, [setValue]);

  const onSubmit = async (values: ResetFormValues) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: values.token.trim(),
          password: values.password,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; message?: string };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? "Unable to update password.");
        return;
      }
      setSuccessMsg(
        data.message ?? "Your password has been updated. You can now sign in."
      );
    } catch {
      setErrorMsg("Network error while resetting password.");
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
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-navy font-display">
                Set a New Password
              </h1>
              <p className="text-xs text-navy-500">
                Choose a strong password (8+ chars, uppercase, lowercase &amp; number)
              </p>
            </div>
          </div>

          {successMsg ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-2.5 text-xs text-emerald-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">{successMsg}</p>
              </div>
              <Link
                href="/login"
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-phoenix-gradient px-5 py-3 text-sm font-bold text-white shadow-card hover:opacity-95 transition"
              >
                Continue to Sign In
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {!hasUrlToken && (
                <div>
                  <label
                    htmlFor="reset-token"
                    className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5"
                  >
                    Reset Token
                  </label>
                  <input
                    id="reset-token"
                    type="text"
                    {...register("token")}
                    placeholder="Paste your reset token"
                    className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 px-3.5 py-2.5 text-xs font-mono text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  />
                  {errors.token && (
                    <p className="text-xs text-rose-600 mt-1">{errors.token.message}</p>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="new-password"
                  className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5"
                >
                  New Password
                </label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  {...register("password")}
                  placeholder="Enter new password"
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
                {errors.password && (
                  <p className="text-xs text-rose-600 mt-1">{errors.password.message}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="confirm-new-password"
                  className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5"
                >
                  Confirm New Password
                </label>
                <input
                  id="confirm-new-password"
                  type="password"
                  autoComplete="new-password"
                  {...register("confirmPassword")}
                  placeholder="Re-enter new password"
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
                {errors.confirmPassword && (
                  <p className="text-xs text-rose-600 mt-1">
                    {errors.confirmPassword.message}
                  </p>
                )}
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-phoenix-gradient px-5 py-3 text-sm font-bold text-white shadow-card hover:opacity-95 transition disabled:opacity-60"
              >
                {isSubmitting ? "Updating Password..." : "Update Password"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
