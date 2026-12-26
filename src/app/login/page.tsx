"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Compass,
  GraduationCap,
  KeyRound,
  Layers,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { usePhoenix } from "@/context/PhoenixContext";
import { UserRole } from "@/types/phoenix";

function resolvePostLoginPath(role: UserRole): string {
  const fallback = `/${role}`;
  if (typeof window === "undefined") return fallback;
  const nextParam = new URLSearchParams(window.location.search).get("next");
  if (
    nextParam &&
    nextParam.startsWith(`/${role}`) &&
    !nextParam.startsWith("//") &&
    !nextParam.includes("://")
  ) {
    return nextParam;
  }
  return fallback;
}

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

type LoginFormValues = z.infer<typeof loginSchema>;

const ROLE_ICON: Record<UserRole, React.ReactNode> = {
  student: <GraduationCap className="h-5 w-5" />,
  teacher: <UserCheck className="h-5 w-5" />,
  parent: <Users className="h-5 w-5" />,
  counsellor: <Compass className="h-5 w-5" />,
  admin: <Layers className="h-5 w-5" />,
  recruiter: <Briefcase className="h-5 w-5" />,
};

interface PublicDemoCard {
  id: string;
  role: UserRole;
  email: string;
  name: string;
  title: string;
}

export default function LoginPage() {
  const reduce = useReducedMotion();
  const { loginWithCredentials, quickLoginRole } = usePhoenix();
  const [hydrated, setHydrated] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<UserRole>("student");
  const [registeredCount, setRegisteredCount] = useState<number>(0);
  const [demoCards, setDemoCards] = useState<PublicDemoCard[]>([]);
  const [serverDemoEnabled, setServerDemoEnabled] = useState<boolean>(false);

  useEffect(() => {
    setHydrated(true);
    fetch("/api/auth/meta", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: {
        ok?: boolean;
        demoAuthEnabled?: boolean;
        registeredAccountsCount?: number;
        demoCards?: PublicDemoCard[];
      }) => {
        if (typeof data.registeredAccountsCount === "number") {
          setRegisteredCount(data.registeredAccountsCount);
        }
        if (typeof data.demoAuthEnabled === "boolean") {
          setServerDemoEnabled(data.demoAuthEnabled);
        }
        if (Array.isArray(data.demoCards)) {
          setDemoCards(data.demoCards);
        }
      })
      .catch(() => {
        // Keep defaults gracefully
      });
  }, []);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const handleSelectCard = (role: UserRole, email: string) => {
    setSelectedRole(role);
    setValue("email", email, { shouldValidate: true });
    setAuthError(null);
  };

  const onSubmit = async (values: LoginFormValues) => {
    setAuthError(null);
    const res = await loginWithCredentials(values.email.trim(), values.password);
    if (!res.ok || !res.role) {
      setAuthError(res.error ?? "Authentication failed");
      return;
    }
    window.location.assign(resolvePostLoginPath(res.role));
  };

  const handleInstantEnter = async (role: UserRole) => {
    setAuthError(null);
    const sess = await quickLoginRole(role);
    if (!sess) {
      setAuthError("Unable to start demo session. Please sign in with email and password.");
      return;
    }
    window.location.assign(resolvePostLoginPath(role));
  };

  const demoAuthVisible =
    serverDemoEnabled ||
    process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === "true" ||
    (process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH !== "false" &&
      process.env.NODE_ENV !== "production");

  return (
    <div className="min-h-screen bg-phoenix-soft py-10 px-4 sm:px-6 lg:px-8 flex flex-col justify-center">
      <div className="max-w-6xl mx-auto w-full space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-navy-700 hover:text-phoenix-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Landing Page
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" />
            Real-Time Signed Session Auth · {registeredCount} Registered Account{registeredCount === 1 ? "" : "s"}
          </span>
        </div>

        <motion.div
          initial={reduce ? { opacity: 1 } : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="grid lg:grid-cols-12 gap-8 items-start"
        >
          {/* Sign In Form */}
          <div className="lg:col-span-5 rounded-3xl border border-phoenix-200 bg-white p-6 sm:p-8 shadow-card-hover space-y-6">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-2xl bg-phoenix-gradient text-white flex items-center justify-center">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-navy font-display">Sign In to Project Phoenix</h1>
                <p className="text-xs text-navy-500">Use your registered account or any demo role</p>
              </div>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  {...register("email")}
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  placeholder="you@institution.edu"
                />
                {errors.email && (
                  <p className="text-xs text-rose-600 mt-1">{errors.email.message}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-navy uppercase tracking-wider">
                    Password
                  </label>
                  <Link
                    href="/forgot-password"
                    className="text-xs font-semibold text-phoenix-700 hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>
                <input
                  type="password"
                  {...register("password")}
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  placeholder="Enter your password"
                />
                {errors.password && (
                  <p className="text-xs text-rose-600 mt-1">{errors.password.message}</p>
                )}
              </div>

              {authError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={!hydrated || isSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-phoenix-gradient px-5 py-3 text-sm font-bold text-white shadow-card hover:opacity-95 transition disabled:opacity-60"
              >
                {!hydrated ? "Loading..." : isSubmitting ? "Signing In..." : "Sign In"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="pt-4 border-t border-phoenix-100 flex items-center justify-between gap-3">
              <span className="text-xs text-navy-600">New to Project Phoenix?</span>
              <Link
                href="/register"
                className="inline-flex items-center gap-1.5 rounded-xl border border-phoenix-300 bg-phoenix-50 px-4 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100 transition"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Create Account
              </Link>
            </div>
          </div>

          {/* Optional Quick Sandbox Role Cards */}
          {demoAuthVisible && demoCards.length > 0 && (
          <div className="lg:col-span-7 rounded-3xl border border-phoenix-200 bg-white p-6 sm:p-8 shadow-card space-y-5">
            <div>
              <h2 className="text-xl font-extrabold text-navy font-display">
                Quick Role Sandbox (Optional)
              </h2>
              <p className="text-xs text-navy-600 mt-1">
                Want to explore pre-seeded workflows before creating your own account? Click <strong>Instant Enter</strong> on any role card below.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              {demoCards.map((acc) => {
                const isSelected = selectedRole === acc.role;
                return (
                  <div
                    key={acc.id}
                    onClick={() => handleSelectCard(acc.role, acc.email)}
                    className={`cursor-pointer rounded-2xl border p-4 transition-all ${
                      isSelected
                        ? "border-phoenix-500 bg-phoenix-50/70 shadow-card"
                        : "border-phoenix-100 bg-white hover:bg-lavender-50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`h-9 w-9 rounded-xl flex items-center justify-center ${
                            isSelected
                              ? "bg-phoenix-gradient text-white"
                              : "bg-phoenix-100 text-phoenix-700"
                          }`}
                        >
                          {ROLE_ICON[acc.role]}
                        </div>
                        <div>
                          <p className="text-sm font-bold text-navy capitalize">{acc.role}</p>
                          <p className="text-xs text-navy-500">{acc.name}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleInstantEnter(acc.role);
                        }}
                        className="rounded-lg bg-white border border-phoenix-200 px-2.5 py-1 text-[11px] font-bold text-phoenix-700 hover:bg-phoenix-600 hover:text-white transition"
                      >
                        Instant Enter
                      </button>
                    </div>
                    <p className="text-[11px] text-navy-600 mt-2.5 truncate">{acc.title}</p>
                    <p className="text-[11px] font-mono text-phoenix-700 mt-1">{acc.email}</p>
                  </div>
                );
              })}
            </div>
          </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
