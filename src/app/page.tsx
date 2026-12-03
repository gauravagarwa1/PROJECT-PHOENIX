"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  Award,
  BookOpen,
  Briefcase,
  Building2,
  CheckCircle2,
  Compass,
  GraduationCap,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  UserCheck,
  Users,
} from "lucide-react";
import { ACADEMIC_STAGES } from "@/data/seedCatalog";
import { FadeInSection, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";

const HOW_PHOENIX_WORKS = [
  {
    title: "Project-Based Learning",
    desc: "Replace rote memorization with real-world builds across 12+ domains starting in Class 6.",
    icon: <BookOpen className="h-5 w-5" />,
  },
  {
    title: "AI-Assisted Evaluation",
    desc: "Instant rubric feedback across 6 dimensions—kept provisional until a human teacher finalizes.",
    icon: <Sparkles className="h-5 w-5" />,
  },
  {
    title: "Skill Discovery",
    desc: "Every approved project updates verified skill graphs and uncovers latent strengths.",
    icon: <Target className="h-5 w-5" />,
  },
  {
    title: "Career Guidance",
    desc: "Evidence-backed Class 9–10 stream exploration and counsellor support without coercion.",
    icon: <Compass className="h-5 w-5" />,
  },
  {
    title: "Higher Ed Specialization",
    desc: "Degree-specific capstones and specialization tracks bridging university to real roles.",
    icon: <GraduationCap className="h-5 w-5" />,
  },
  {
    title: "Industry Connection",
    desc: "Solve live challenges from partner companies and request 1-on-1 practitioner mentorship.",
    icon: <Building2 className="h-5 w-5" />,
  },
  {
    title: "Employment Readiness",
    desc: "Consent-based graduate matching where companies hire for verified proof—never exposing minors.",
    icon: <Briefcase className="h-5 w-5" />,
  },
];

const STAKEHOLDERS = [
  {
    id: "students",
    label: "Students",
    icon: <GraduationCap className="h-4 w-4" />,
    headline: "Discover what excites you—and prove what you can build.",
    points: [
      "Explore Science, Tech, Business, Healthcare, Design & Policy from Class 6",
      "Receive structured 6-criterion AI feedback before teacher review",
      "Carry one continuous verified portfolio into college and career",
    ],
  },
  {
    id: "parents",
    label: "Parents",
    icon: <Users className="h-4 w-4" />,
    headline: "See your child's real strengths beyond exam percentages.",
    points: [
      "Annual & monthly holistic development reports built on completed projects",
      "Clear view of emerging interests and constructive teacher remarks",
      "Respects student privacy—private counselling notes stay protected",
    ],
  },
  {
    id: "teachers",
    label: "Teachers",
    icon: <UserCheck className="h-4 w-4" />,
    headline: "Spend less time on first-pass grading, more time mentoring.",
    points: [
      "AI evaluation pre-scores rubrics and highlights mistakes provisionally",
      "Approve, adjust marks, or return submissions with one click",
      "Automatically updates student skills, certificates, and parent reports",
    ],
  },
  {
    id: "institutions",
    label: "Institutions",
    icon: <Layers className="h-4 w-4" />,
    headline: "Track skill readiness across every class, section, and stream.",
    points: [
      "School-to-college analytics across completion, domains, and engagement",
      "Identify learners needing counsellor attention early",
      "Standardize NEP-aligned experiential portfolios effortlessly",
    ],
  },
  {
    id: "companies",
    label: "Companies",
    icon: <Building2 className="h-4 w-4" />,
    headline: "Hire consenting graduates with verifiable project evidence.",
    points: [
      "Match against real demonstrated skills instead of generic resume claims",
      "Sponsor industry challenges to spot top talent early",
      "Strict child-safety architecture: school-age learners are never searchable",
    ],
  },
];

export default function LandingPage() {
  const reduce = useReducedMotion();
  const router = useRouter();
  const { quickLoginRole } = usePhoenix();
  const [activeStageIdx, setActiveStageIdx] = useState(1); // Highlight Class 9-10 by default
  const [activeStakeholder, setActiveStakeholder] = useState("students");

  const activeStage = ACADEMIC_STAGES[activeStageIdx];
  const stakeholderInfo =
    STAKEHOLDERS.find((s) => s.id === activeStakeholder) ?? STAKEHOLDERS[0];

  const handleInstantDemo = () => {
    quickLoginRole("student");
    router.push("/student");
  };

  return (
    <div className="min-h-screen bg-lavender-50 text-navy">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white/80 backdrop-blur-md border-b border-phoenix-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-phoenix-gradient flex items-center justify-center text-white font-extrabold shadow-sm">
              P
            </div>
            <div>
              <span className="font-display font-extrabold tracking-tight text-navy text-base">
                PROJECT PHOENIX
              </span>
              <span className="hidden sm:inline-block ml-2 rounded-full bg-phoenix-100 px-2 py-0.5 text-[10px] font-bold text-phoenix-700 uppercase">
                Class 6 → Employment
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-navy-700">
            <a href="#journey" className="hover:text-phoenix-700 transition">
              6-Stage Journey
            </a>
            <a href="#how-it-works" className="hover:text-phoenix-700 transition">
              How It Works
            </a>
            <a href="#stakeholders" className="hover:text-phoenix-700 transition">
              Ecosystem
            </a>
            <Link href="/explore" className="hover:text-phoenix-700 transition">
              Stage Explorer
            </Link>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              href="/login"
              className="rounded-xl border border-phoenix-200 bg-white px-4 py-2 text-sm font-semibold text-phoenix-800 hover:bg-phoenix-50 transition"
            >
              Sign In
            </Link>
            <Link
              href="/register"
              className="rounded-xl bg-phoenix-gradient px-4 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-95 transition"
            >
              Create Account
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-16 pb-20 sm:pt-24 sm:pb-28 bg-phoenix-soft">
        {/* Floating decorative shapes */}
        {!reduce && (
          <>
            <motion.div
              animate={{ y: [0, -14, 0], rotate: [0, 4, 0] }}
              transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
              className="pointer-events-none absolute -top-12 right-[8%] h-56 w-56 rounded-full bg-phoenix-300/25 blur-3xl"
            />
            <motion.div
              animate={{ y: [0, 16, 0], rotate: [0, -5, 0] }}
              transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
              className="pointer-events-none absolute bottom-0 left-[4%] h-64 w-64 rounded-full bg-indigo-300/20 blur-3xl"
            />
          </>
        )}

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="grid lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <motion.div
                initial={reduce ? { opacity: 1 } : { opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45 }}
                className="inline-flex items-center gap-2 rounded-full border border-phoenix-200 bg-white/90 px-4 py-1.5 text-xs font-bold text-phoenix-700 shadow-sm"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Discover. Develop. Demonstrate. Become.
              </motion.div>

              <motion.h1
                initial={reduce ? { opacity: 1 } : { opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.08 }}
                className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-navy font-display leading-[1.08]"
              >
                Your Potential Should Not Be{" "}
                <span className="bg-phoenix-gradient bg-clip-text text-transparent">
                  Discovered by Accident.
                </span>
              </motion.h1>

              <motion.p
                initial={reduce ? { opacity: 1 } : { opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.16 }}
                className="text-base sm:text-lg text-navy-600 max-w-2xl leading-relaxed"
              >
                Project Phoenix transforms education into a continuous journey of discovery,
                practical learning, skill development and career readiness—guiding learners from
                Class 6 through Graduation and ethical, proof-first employment.
              </motion.p>

              <motion.div
                initial={reduce ? { opacity: 1 } : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.24 }}
                className="flex flex-wrap items-center gap-3.5 pt-2"
              >
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-2xl bg-phoenix-gradient px-7 py-3.5 text-sm font-bold text-white shadow-card-hover hover:opacity-95 transition"
                >
                  Create Account
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/explore"
                  className="inline-flex items-center gap-2 rounded-2xl border border-phoenix-300 bg-white px-6 py-3.5 text-sm font-bold text-phoenix-800 shadow-card hover:bg-phoenix-50 transition"
                >
                  Explore Phoenix
                  <Compass className="h-4 w-4" />
                </Link>
                <button
                  type="button"
                  onClick={handleInstantDemo}
                  className="inline-flex items-center gap-2 rounded-2xl border border-phoenix-200 bg-white/80 px-5 py-3.5 text-sm font-semibold text-navy-700 hover:bg-phoenix-50 transition"
                >
                  Quick Demo
                </button>
              </motion.div>

              <motion.div
                initial={reduce ? { opacity: 1 } : { opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.6, delay: 0.32 }}
                className="pt-4 flex flex-wrap items-center gap-6 text-xs font-semibold text-navy-600"
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  6 Complete Portals
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  29 Seeded Projects (Class 6–Grad)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-4 w-4 text-phoenix-600" />
                  Zero Recruiter Access to Minors
                </span>
              </motion.div>
            </div>

            {/* Hero Interactive Live Snapshot Card */}
            <motion.div
              initial={reduce ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
              className="lg:col-span-5"
            >
              <div className="rounded-3xl border border-phoenix-200 bg-white/95 backdrop-blur-md p-6 shadow-2xl space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-phoenix-600">
                      Featured Demo Journey
                    </p>
                    <h3 className="text-lg font-bold text-navy mt-0.5">
                      Aarav Sharma · Class 10
                    </h3>
                  </div>
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-700">
                    8 Verified Builds
                  </span>
                </div>

                <div className="rounded-2xl bg-lavender-50 border border-phoenix-100 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-navy-600">
                    <span>Flagship Project</span>
                    <span className="text-emerald-700 font-bold">Teacher Finalized: 92/100</span>
                  </div>
                  <p className="text-sm font-bold text-navy">Smart Water Conservation System</p>
                  <p className="text-xs text-navy-600">
                    IoT moisture + ultrasonic tank controller saving ~420 L/day with 4.2-month payback.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <p className="text-xs font-bold text-navy-500 uppercase tracking-wider">
                    Verified Skills & Stream Signals
                  </p>
                  {[
                    { name: "IoT System Design", pct: 84 },
                    { name: "Water Conservation Engineering", pct: 86 },
                    { name: "Cost-Benefit Analysis", pct: 78 },
                  ].map((sk) => (
                    <div key={sk.name} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold text-navy">
                        <span>{sk.name}</span>
                        <span className="text-phoenix-700">{sk.pct}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-phoenix-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-phoenix-gradient"
                          style={{ width: `${sk.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-phoenix-100 flex items-center justify-between">
                  <span className="text-xs text-navy-600">
                    Suggested: <strong className="text-navy">IoT Systems / Data Analyst</strong>
                  </span>
                  <button
                    type="button"
                    onClick={handleInstantDemo}
                    className="text-xs font-bold text-phoenix-700 hover:text-phoenix-900 inline-flex items-center gap-1"
                  >
                    Open Aarav&apos;s Portal <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Class 6-to-Employment Interactive Journey */}
      <section id="journey" className="py-20 bg-white border-y border-phoenix-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <FadeInSection className="text-center max-w-3xl mx-auto mb-12">
            <span className="text-xs font-bold uppercase tracking-widest text-phoenix-600">
              Continuous 6-Stage Architecture
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-navy font-display mt-2">
              From Class 6 Curiosity to Consent-Based Employment
            </h2>
            <p className="text-sm sm:text-base text-navy-600 mt-3">
              Select any stage below to inspect how practical projects, AI evaluation, and guidance evolve as the learner grows.
            </p>
          </FadeInSection>

          {/* Interactive Stage Selector Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-8">
            {ACADEMIC_STAGES.map((stage, idx) => {
              const selected = idx === activeStageIdx;
              return (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => setActiveStageIdx(idx)}
                  className={`relative rounded-2xl p-4 text-left border transition-all ${
                    selected
                      ? "border-phoenix-500 bg-phoenix-50 shadow-card"
                      : "border-phoenix-100 bg-white hover:bg-lavender-50"
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase tracking-wider text-phoenix-600">
                    Stage {stage.stageNumber}
                  </span>
                  <p className="text-sm font-bold text-navy mt-1">{stage.shortLabel}</p>
                  <p className="text-[11px] text-navy-500 mt-0.5 line-clamp-1">{stage.tagline}</p>
                </button>
              );
            })}
          </div>

          {/* Active Stage Details */}
          <motion.div
            key={activeStage.id}
            initial={reduce ? { opacity: 1 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28 }}
            className="rounded-3xl border border-phoenix-200 bg-lavender-50 p-6 sm:p-10 grid lg:grid-cols-12 gap-8 items-center"
          >
            <div className="lg:col-span-7 space-y-4">
              <div className="inline-flex items-center gap-2 rounded-full bg-white border border-phoenix-200 px-3 py-1 text-xs font-bold text-phoenix-700">
                <TrendingUp className="h-3.5 w-3.5" />
                {activeStage.ageOrClassRange}
              </div>
              <h3 className="text-2xl sm:text-3xl font-extrabold text-navy font-display">
                {activeStage.label}
              </h3>
              <p className="text-base text-navy-600 leading-relaxed">{activeStage.description}</p>
              <div className="flex flex-wrap gap-2 pt-2">
                {activeStage.keyFocus.map((f) => (
                  <span
                    key={f}
                    className="rounded-xl bg-white border border-phoenix-200 px-3 py-1.5 text-xs font-semibold text-navy"
                  >
                    {f}
                  </span>
                ))}
              </div>
            </div>
            <div className="lg:col-span-5 rounded-2xl bg-white border border-phoenix-100 p-6 shadow-card space-y-4">
              <p className="text-xs font-bold uppercase tracking-wider text-navy-500">
                Stage {activeStage.stageNumber} Safeguards & Outcomes
              </p>
              <ul className="space-y-3 text-sm text-navy-700">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                  <span>
                    {activeStage.stageNumber <= 3
                      ? "Protected learning environment: recruiter search strictly disabled for school students."
                      : "Industry-aligned capstones and skill-gap diagnostics ready for career launch."}
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                  <span>
                    AI rubric evaluations remain provisional until human educator sign-off.
                  </span>
                </li>
              </ul>
              <Link
                href={`/explore?stage=${activeStage.id}`}
                className="inline-flex items-center gap-2 text-sm font-bold text-phoenix-700 hover:text-phoenix-900"
              >
                Inspect projects in {activeStage.shortLabel}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </motion.div>
        </div>
      </section>

      {/* How Phoenix Works */}
      <section id="how-it-works" className="py-20 bg-lavender-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <FadeInSection className="max-w-2xl mb-12">
            <span className="text-xs font-bold uppercase tracking-widest text-phoenix-600">
              7 Connected Pillars
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-navy font-display mt-2">
              How Project Phoenix Works
            </h2>
            <p className="text-sm sm:text-base text-navy-600 mt-3">
              Every project completed feeds a compounding intelligence loop across skills, guidance, specialization, and ethical career matching.
            </p>
          </FadeInSection>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {HOW_PHOENIX_WORKS.map((item, idx) => (
              <FadeInSection key={item.title} delay={idx * 0.04}>
                <HoverLiftCard className="p-6 h-full flex flex-col">
                  <div className="h-11 w-11 rounded-2xl bg-phoenix-100 text-phoenix-700 flex items-center justify-center mb-4">
                    {item.icon}
                  </div>
                  <h3 className="text-base font-bold text-navy">{item.title}</h3>
                  <p className="text-xs sm:text-sm text-navy-600 mt-2 leading-relaxed">
                    {item.desc}
                  </p>
                </HoverLiftCard>
              </FadeInSection>
            ))}
            <FadeInSection delay={0.3}>
              <div className="rounded-2xl bg-phoenix-gradient p-6 text-white h-full flex flex-col justify-between shadow-card-hover">
                <div>
                  <Award className="h-8 w-8 text-phoenix-200 mb-3" />
                  <h3 className="text-lg font-bold font-display">Try Every Workflow Live</h3>
                  <p className="text-xs text-phoenix-100 mt-2 leading-relaxed">
                    Submit a project, trigger the 5-stage AI evaluator, approve it as a Teacher, and watch skills & parent reports update live.
                  </p>
                </div>
                <Link
                  href="/login"
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-phoenix-800 w-fit hover:bg-phoenix-50 transition"
                >
                  Open Role Switcher <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </FadeInSection>
          </div>
        </div>
      </section>

      {/* Stakeholder Benefits */}
      <section id="stakeholders" className="py-20 bg-white border-t border-phoenix-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <FadeInSection className="text-center max-w-2xl mx-auto mb-10">
            <span className="text-xs font-bold uppercase tracking-widest text-phoenix-600">
              One Shared Ecosystem
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-navy font-display mt-2">
              Designed for Every Stakeholder
            </h2>
          </FadeInSection>

          <div className="flex flex-wrap justify-center gap-2 mb-8">
            {STAKEHOLDERS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveStakeholder(s.id)}
                className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition ${
                  activeStakeholder === s.id
                    ? "bg-phoenix-gradient text-white shadow-sm"
                    : "bg-lavender-50 text-navy-700 border border-phoenix-100 hover:bg-phoenix-50"
                }`}
              >
                {s.icon}
                {s.label}
              </button>
            ))}
          </div>

          <motion.div
            key={stakeholderInfo.id}
            initial={reduce ? { opacity: 1 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            className="max-w-4xl mx-auto rounded-3xl border border-phoenix-200 bg-lavender-50 p-8 sm:p-10"
          >
            <h3 className="text-xl sm:text-2xl font-bold text-navy font-display">
              {stakeholderInfo.headline}
            </h3>
            <div className="grid sm:grid-cols-3 gap-4 mt-6">
              {stakeholderInfo.points.map((pt) => (
                <div
                  key={pt}
                  className="rounded-2xl bg-white border border-phoenix-100 p-4 flex items-start gap-2.5 shadow-sm"
                >
                  <CheckCircle2 className="h-4 w-4 text-phoenix-600 mt-0.5 shrink-0" />
                  <p className="text-xs sm:text-sm text-navy-700 leading-relaxed">{pt}</p>
                </div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-phoenix-950 text-white py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid md:grid-cols-4 gap-10">
          <div className="md:col-span-2 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-phoenix-gradient flex items-center justify-center font-bold">
                P
              </div>
              <span className="font-display font-extrabold text-lg">PROJECT PHOENIX</span>
            </div>
            <p className="text-sm text-phoenix-200 max-w-md leading-relaxed">
              Discover. Develop. Demonstrate. Become. A continuous Class 6-to-Employment ecosystem built for practical learning, ethical AI feedback, and proof-first careers.
            </p>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs text-phoenix-200">
              <ShieldCheck className="h-3.5 w-3.5" />
              Competition Demonstration Build · Browser Local Persistence
            </div>
          </div>

          <div className="space-y-2.5 text-sm">
            <p className="font-bold text-white">Portals</p>
            <ul className="space-y-1.5 text-phoenix-200">
              <li><Link href="/student" className="hover:text-white">Student Portal</Link></li>
              <li><Link href="/teacher" className="hover:text-white">Teacher Portal</Link></li>
              <li><Link href="/parent" className="hover:text-white">Parent Portal</Link></li>
              <li><Link href="/counsellor" className="hover:text-white">Counsellor Portal</Link></li>
              <li><Link href="/admin" className="hover:text-white">Institution Admin</Link></li>
              <li><Link href="/recruiter" className="hover:text-white">Recruiter Portal</Link></li>
            </ul>
          </div>

          <div className="space-y-2.5 text-sm">
            <p className="font-bold text-white">Explore</p>
            <ul className="space-y-1.5 text-phoenix-200">
              <li><Link href="/explore" className="hover:text-white">6-Stage Curriculum Explorer</Link></li>
              <li><Link href="/login" className="hover:text-white">Demo Credentials & Login</Link></li>
              <li><Link href="/student/projects/proj-smart-water" className="hover:text-white">Smart Water Case Study</Link></li>
            </ul>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-10 pt-6 border-t border-white/10 text-xs text-phoenix-300 flex flex-wrap justify-between gap-2">
          <span>© 2026 Project Phoenix Ecosystem Demonstration</span>
          <span>All AI evaluations are transparent deterministic simulations awaiting teacher review.</span>
        </div>
      </footer>
    </div>
  );
}
