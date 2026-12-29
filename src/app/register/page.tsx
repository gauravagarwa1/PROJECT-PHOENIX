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
  CheckCircle2,
  GraduationCap,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { usePhoenix } from "@/context/PhoenixContext";
import { AcademicStageId } from "@/types/phoenix";

const registerSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your full name (at least 2 characters)"),
    email: z.string().trim().email("Enter a valid email address"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(/[A-Z]/, "Include at least one uppercase letter")
      .regex(/[a-z]/, "Include at least one lowercase letter")
      .regex(/[0-9]/, "Include at least one number"),
    confirmPassword: z.string().min(1, "Please confirm your password"),
    role: z.enum(["student", "parent"]),
    institution: z.string().min(2, "Enter school, college, or organization name"),
    location: z.string().optional(),
    // Role-specific optional fields
    stageId: z
      .enum([
        "stage_1_6_8",
        "stage_2_9_10",
        "stage_3_11_12",
        "stage_4_graduation",
        "stage_5_career_prep",
        "stage_6_employment",
      ])
      .optional(),
    classOrYear: z.string().optional(),
    section: z.string().trim().max(24, "Section must be 24 characters or fewer").optional(),
    rollNumber: z.string().trim().max(40, "Student ID / Roll No must be 40 characters or fewer").optional(),
    age: z.coerce.number().min(10).max(80).optional(),
    primaryInterest: z.string().optional(),
    childEmail: z.string().optional(),
    guardianInviteCode: z.string().trim().optional(),
    relation: z.string().optional(),
    companyName: z.string().optional(),
    industry: z.string().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

type RegisterFormValues = z.infer<typeof registerSchema>;

const ROLE_CARDS: { role: "student" | "parent"; label: string; desc: string; icon: React.ReactNode }[] = [
  { role: "student", label: "Student", desc: "Class 6 to Graduation", icon: <GraduationCap className="h-4 w-4" /> },
  { role: "parent", label: "Parent", desc: "Child Growth Reports", icon: <Users className="h-4 w-4" /> },
];

export default function RegisterPage() {
  const reduce = useReducedMotion();
  const { registerAccount } = usePhoenix();
  const [hydrated, setHydrated] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [developmentVerificationUrl, setDevelopmentVerificationUrl] = useState<string | null>(null);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      role: "student",
      institution: "Phoenix International School",
      location: "Bengaluru, India",
      stageId: "stage_2_9_10",
      classOrYear: "Class 10",
      section: "",
      rollNumber: "",
      age: 15,
      primaryInterest: "Technology",
      relation: "Parent",
    },
  });

  const activeRole = watch("role");
  const activeStage = watch("stageId") as AcademicStageId | undefined;

  const onSubmit = async (vals: RegisterFormValues) => {
    setServerError(null);
    setVerificationNotice(null);
    setDevelopmentVerificationUrl(null);
    setRegisteredEmail(null);
    setResendNotice(null);
    const { confirmPassword, ...payload } = vals;
    void confirmPassword;
    const res = await registerAccount(payload);
    if (!res.ok) {
      setServerError(res.error ?? "Unable to create account.");
      return;
    }
    if (res.verificationRequired) {
      setRegisteredEmail(vals.email.trim());
      setVerificationNotice("Account created. Please verify your email using the link sent to your inbox before signing in.");
      setDevelopmentVerificationUrl(res.verificationUrl ?? null);
      return;
    }
    if (!res.role) {
      setServerError("Account created, but sign-in is not available yet. Please verify your email.");
      return;
    }
    window.location.assign(`/${res.role}`);
  };

  const resendVerification = async () => {
    if (!registeredEmail || resendBusy) return;
    setResendBusy(true);
    setResendNotice(null);
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: registeredEmail }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
        developmentVerificationUrl?: string;
      };
      if (!response.ok || !data.ok) {
        setResendNotice(data.error ?? "Unable to resend the verification email. Please try again.");
        return;
      }
      setResendNotice(data.message ?? "If the account requires verification, a new link will be sent.");
      setDevelopmentVerificationUrl(data.developmentVerificationUrl ?? null);
    } catch {
      setResendNotice("Network error while requesting a new verification email.");
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-phoenix-soft py-10 px-4 sm:px-6 lg:px-8 flex flex-col justify-center">
      <div className="max-w-4xl mx-auto w-full space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-navy-700 hover:text-phoenix-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Project Phoenix
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" />
            Real-Time Accounts · Salted Scrypt Auth & Signed Session
          </span>
        </div>

        <motion.div
          initial={reduce ? { opacity: 1 } : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="rounded-3xl border border-phoenix-200 bg-white p-6 sm:p-8 shadow-card-hover space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-phoenix-100 pb-5">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-2xl bg-phoenix-gradient text-white flex items-center justify-center">
                <UserPlus className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-navy font-display">
                  Create Your Project Phoenix Account
                </h1>
                <p className="text-xs text-navy-600 mt-0.5">
                  Start your live journey from Class 6 through Graduation & Consent-Based Employment.
                </p>
              </div>
            </div>
            <Link
              href="/login"
              className="text-xs font-bold text-phoenix-700 hover:underline"
            >
              Already have an account? Sign In →
            </Link>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
            {/* Role Picker */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-navy mb-2.5">
                1. Choose Your Ecosystem Role
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {ROLE_CARDS.map((card) => {
                  const selected = activeRole === card.role;
                  return (
                    <button
                      key={card.role}
                      type="button"
                      onClick={() => setValue("role", card.role, { shouldValidate: true })}
                      className={`rounded-2xl border p-3 text-left transition ${
                        selected
                          ? "border-phoenix-500 bg-phoenix-50 shadow-card"
                          : "border-phoenix-100 bg-white hover:bg-lavender-50"
                      }`}
                    >
                      <div
                        className={`h-8 w-8 rounded-xl flex items-center justify-center mb-2 ${
                          selected
                            ? "bg-phoenix-gradient text-white"
                            : "bg-phoenix-100 text-phoenix-700"
                        }`}
                      >
                        {card.icon}
                      </div>
                      <p className="text-xs font-bold text-navy">{card.label}</p>
                      <p className="text-[10px] text-navy-500 mt-0.5">{card.desc}</p>
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Teacher, counsellor, institution administrator, and recruiter accounts are created only through an approved institution or organisation invitation. Contact your institution administrator to request access.
              </p>
            </div>

            {/* Common Account Fields */}
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-navy mb-1">Full Name</label>
                <input
                  type="text"
                  {...register("name")}
                  placeholder="e.g., Riya Deshmukh"
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
                {errors.name && <p className="text-xs text-rose-600 mt-1">{errors.name.message}</p>}
              </div>

              <div>
                <label className="block text-xs font-bold text-navy mb-1">Email Address</label>
                <input
                  type="email"
                  {...register("email")}
                  placeholder="you@institution.edu"
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
                {errors.email && <p className="text-xs text-rose-600 mt-1">{errors.email.message}</p>}
              </div>

              <div>
                <label className="block text-xs font-bold text-navy mb-1">
                  Password (8+ chars, upper, lower & number)
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  {...register("password")}
                  placeholder="e.g., Phoenix2026"
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
                {errors.password && <p className="text-xs text-rose-600 mt-1">{errors.password.message}</p>}
              </div>

              <div>
                <label className="block text-xs font-bold text-navy mb-1">
                  Confirm Password
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  {...register("confirmPassword")}
                  placeholder="Re-enter your password"
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
                {errors.confirmPassword && (
                  <p className="text-xs text-rose-600 mt-1">{errors.confirmPassword.message}</p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-navy mb-1">
                  {activeRole === "recruiter" ? "Company / Organization" : "School / University / Institution"}
                </label>
                <input
                  type="text"
                  {...register("institution")}
                  className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 px-3.5 py-2.5 text-sm text-navy focus:outline-none focus:ring-2 focus:ring-phoenix-500"
                />
                {errors.institution && (
                  <p className="text-xs text-rose-600 mt-1">{errors.institution.message}</p>
                )}
              </div>
            </div>

            {/* Role-specific Onboarding */}
            {activeRole === "student" && (
              <div className="rounded-2xl border border-phoenix-100 bg-lavender-50/60 p-4 grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Academic Stage</label>
                  <select
                    {...register("stageId")}
                    onChange={(e) => {
                      const val = e.target.value as AcademicStageId;
                      setValue("stageId", val);
                      if (val === "stage_1_6_8") {
                        setValue("classOrYear", "Class 7");
                        setValue("age", 12);
                      } else if (val === "stage_2_9_10") {
                        setValue("classOrYear", "Class 10");
                        setValue("age", 15);
                      } else if (val === "stage_3_11_12") {
                        setValue("classOrYear", "Class 12");
                        setValue("age", 17);
                      } else {
                        setValue("classOrYear", "Graduation Final Year");
                        setValue("age", 21);
                      }
                    }}
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy"
                  >
                    <option value="stage_1_6_8">Stage 1 (Class 6–8)</option>
                    <option value="stage_2_9_10">Stage 2 (Class 9–10)</option>
                    <option value="stage_3_11_12">Stage 3 (Class 11–12)</option>
                    <option value="stage_4_graduation">Stage 4 (Graduation)</option>
                    <option value="stage_5_career_prep">Stage 5 (Career Prep)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Class / Year</label>
                  <input
                    type="text"
                    {...register("classOrYear")}
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Section</label>
                  <input
                    type="text"
                    {...register("section")}
                    placeholder="e.g., A, B, CS-1"
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                  {errors.section && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.section.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Student ID / Roll No</label>
                  <input
                    type="text"
                    {...register("rollNumber")}
                    placeholder="e.g., PHX-2026-042 / Roll 14"
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                  {errors.rollNumber && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.rollNumber.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Age</label>
                  <input
                    type="number"
                    {...register("age")}
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Top Interest</label>
                  <select
                    {...register("primaryInterest")}
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-semibold text-navy"
                  >
                    <option value="Technology">Technology</option>
                    <option value="Science">Science</option>
                    <option value="Business">Business</option>
                    <option value="Healthcare awareness">Healthcare</option>
                    <option value="Design">Design</option>
                    <option value="Environment">Environment</option>
                    <option value="Finance">Finance</option>
                    <option value="Public policy">Public policy</option>
                  </select>
                </div>

                <div className="sm:col-span-3 text-[11px] text-navy-600 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  <span>
                    {activeStage === "stage_4_graduation" || activeStage === "stage_5_career_prep"
                      ? "Adult graduates can opt into recruiter visibility anytime in Profile Settings."
                      : "School-age learner protection enabled automatically: recruiters can never search or view your profile."}
                  </span>
                </div>
              </div>
            )}

            {activeRole === "parent" && (
              <div className="rounded-2xl border border-phoenix-100 bg-lavender-50/60 p-4 grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Child&apos;s Registered Student Email (Required)
                  </label>
                  <input
                    type="email"
                    required
                    {...register("childEmail")}
                    placeholder="Enter child's student email"
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">
                    Guardian Invitation Code (Required)
                  </label>
                  <input
                    type="text"
                    required
                    {...register("guardianInviteCode")}
                    placeholder="e.g., PHX-GDN-XXXX-XXXX"
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs font-mono text-navy"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Relationship</label>
                  <input
                    type="text"
                    {...register("relation")}
                    placeholder="Mother / Father / Guardian"
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                </div>
                <div className="sm:col-span-3 text-[11px] text-navy-600">
                  For child safety, ask your student (in <strong>Profile &amp; Settings</strong>) or school administrator for a one-time Guardian Invitation Code.
                </div>
              </div>
            )}

            {activeRole === "recruiter" && (
              <div className="rounded-2xl border border-phoenix-100 bg-lavender-50/60 p-4 grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Company Name</label>
                  <input
                    type="text"
                    {...register("companyName")}
                    placeholder="e.g., Acme Analytics"
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-navy mb-1">Industry</label>
                  <input
                    type="text"
                    {...register("industry")}
                    placeholder="e.g., Fintech, CleanTech, SaaS"
                    className="w-full rounded-xl border border-phoenix-200 bg-white px-3 py-2 text-xs text-navy"
                  />
                </div>
              </div>
            )}

            {serverError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                {serverError}
              </div>
            )}
            {verificationNotice && (
              <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">
                {verificationNotice} After verification, return to <Link href="/login" className="underline">Sign In</Link>.
                {developmentVerificationUrl && (
                  <span className="mt-2 block">
                    Development-only link: <a href={developmentVerificationUrl} className="underline break-all">Verify email</a>
                  </span>
                )}
                {registeredEmail && (
                  <div className="mt-3 border-t border-emerald-200 pt-3">
                    <p className="text-xs font-medium text-emerald-900">
                      Didn&apos;t receive the email? Check your spam folder, then request another link.
                    </p>
                    <button
                      type="button"
                      onClick={resendVerification}
                      disabled={resendBusy}
                      className="mt-2 inline-flex items-center justify-center rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {resendBusy ? "Sending..." : "Resend verification email"}
                    </button>
                    {resendNotice && <p role="status" className="mt-2 text-xs font-medium text-emerald-900">{resendNotice}</p>}
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={!hydrated || isSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-phoenix-gradient px-6 py-3.5 text-sm font-bold text-white shadow-card hover:opacity-95 transition disabled:opacity-60"
            >
              {!hydrated ? "Loading..." : isSubmitting ? "Creating Account..." : "Create Account & Enter Portal"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </motion.div>
      </div>
    </div>
  );
}
