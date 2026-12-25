"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  Briefcase,
  FolderKanban,
  GraduationCap,
  Sparkles,
} from "lucide-react";

const PROJECT_TABS = [
  {
    href: "/student/projects",
    label: "Discover Projects (Library)",
    icon: <BookOpen className="h-3.5 w-3.5" />,
  },
  {
    href: "/student/my-projects",
    label: "My Projects & Submissions",
    icon: <FolderKanban className="h-3.5 w-3.5" />,
  },
] as const;

const CAREER_TABS = [
  {
    href: "/student/careers",
    label: "Discover Careers",
    icon: <Briefcase className="h-3.5 w-3.5" />,
  },
  {
    href: "/student/skill-gap",
    label: "Skill Gap Analysis",
    icon: <BarChart3 className="h-3.5 w-3.5" />,
  },
  {
    href: "/student/ai-feedback",
    label: "AI Feedback",
    icon: <Sparkles className="h-3.5 w-3.5" />,
  },
  {
    href: "/student/recommendations",
    label: "Career Prep & Courses",
    icon: <GraduationCap className="h-3.5 w-3.5" />,
  },
] as const;

function TabStrip({
  tabs,
  ariaLabel,
}: {
  tabs: ReadonlyArray<{ href: string; label: string; icon: React.ReactNode }>;
  ariaLabel: string;
}) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={ariaLabel}
      className="flex flex-wrap gap-2 rounded-2xl border border-phoenix-100 bg-white p-1.5 shadow-sm"
    >
      {tabs.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              active
                ? "bg-phoenix-gradient text-white shadow-sm"
                : "text-navy-700 hover:bg-lavender-50 hover:text-phoenix-700"
            }`}
          >
            {tab.icon}
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function ProjectsSectionTabs() {
  return <TabStrip tabs={PROJECT_TABS} ariaLabel="Projects Section Navigation" />;
}

export function CareerGuidanceTabs() {
  return <TabStrip tabs={CAREER_TABS} ariaLabel="AI Career Guidance Navigation" />;
}
