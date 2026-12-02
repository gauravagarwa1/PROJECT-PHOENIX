"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
  ShieldAlert,
  UserCheck,
  Users,
} from "lucide-react";
import { usePhoenix } from "@/context/PhoenixContext";
import { UserRole } from "@/types/phoenix";

const loginSchema = z.object({
  email: z.string().email("Enter a valid demo email address"),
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

export default function LoginPage() {
  const router = useRouter();
  const reduce = useReducedMotion();
  const { db, loginWithCredentials, quickLoginRole } = usePhoenix();
  const [authError, setAuthError] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<UserRole>("student");

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "student@phoenix.demo",
      password: "Phoenix123",
    },
  });

  const handleSelectCard = (role: UserRole, email: string) => {
    setSelectedRole(role);
    setValue("email", email, { shouldValidate: true });
    setValue("password", "Phoenix123", { shouldValidate: true });
    setAuthError(null);
  };

  const onSubmit = (values: LoginFormValues) => {
    setAuthError(null);
    const res = loginWithCredentials(values.email, values.password);
    if (!res.ok || !res.role) {
      setAuthError(res.error ?? "Authentication failed");
      return;
    }
    router.push(`/${res.role}`);
  };

  const handleInstantEnter = (role: UserRole) => {
    quickLoginRole(role);
    router.push(`/${role}`);
  };

  return (
    <div className="min-h-screen bg-phoenix-soft py-10 px-4 sm:px-6 lg:px-8 flex flex-col justify-center">
      <div className="max-w-6xl mx-auto w-full space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-navy-700 hover:text-phoenix-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Landing Page
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-amber-800">
            <ShieldAlert className="h-3.5 w-3.5" />
            Demonstration Authentication (Not Production Security)
          </span>
        </div>

        <motion.div
          initial={reduce ? { opacity: 1 } : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="grid lg:grid-cols-12 gap-8 items-start"
        >
          {/* Role Selection Cards */}
          <div className="lg:col-span-7 rounded-3xl border border-phoenix-200 bg-white p-6 sm:p-8 shadow-card space-y-5">
            <div>
              <h1 className="text-2xl font-extrabold text-navy font-display">
                Select a Role to Experience Project Phoenix
              </h1>
              <p className="text-sm text-navy-600 mt-1">
                Click any role card to prefill credentials, or use <strong>Instant Enter</strong> to jump directly into that portal. Password for all demo accounts is <code className="bg-phoenix-50 px-1.5 py-0.5 rounded font-bold text-phoenix-800">Phoenix123</code>.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              {db.accounts.map((acc) => {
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
                          handleInstantEnter(acc.role);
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

          {/* Login Form */}
          <div className="lg:col-span-5 rounded-3xl border border-phoenix-200 bg-white p-6 sm:p-8 shadow-card-hover space-y-6">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-2xl bg-phoenix-gradient text-white flex items-center justify-center">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-navy font-display">Demo Portal Sign In</h2>
                <p className="text-xs text-navy-500">Validated with React Hook Form + Zod</p>
              </div>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5">
                  Demo Email
                </label>
                <input
                  type="email"
                  {...register("email")}
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  placeholder="student@phoenix.demo"
                />
                {errors.email && (
                  <p className="text-xs text-rose-600 mt-1">{errors.email.message}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5">
                  Demo Password
                </label>
                <input
                  type="password"
                  {...register("password")}
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/50 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                  placeholder="Phoenix123"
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
                disabled={isSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-phoenix-gradient px-5 py-3 text-sm font-bold text-white shadow-card hover:opacity-95 transition disabled:opacity-60"
              >
                Sign In to Selected Portal
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="rounded-2xl bg-lavender-50 border border-phoenix-100 p-4 space-y-1.5 text-xs text-navy-600">
              <p className="font-bold text-navy">Competition Evaluator Tip:</p>
              <p>
                Log in as <strong>Student (Aarav Sharma)</strong> to inspect or submit a project, then switch to <strong>Teacher (Meera Nair)</strong> using the top header dropdown to review the AI evaluation and approve marks—and watch Parent & Skill records update live.
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
