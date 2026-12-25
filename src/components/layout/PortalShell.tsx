"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Compass,
  FileCheck2,
  FolderKanban,
  GraduationCap,
  Home,
  LayoutDashboard,
  Layers,
  LogOut,
  Mail,
  Menu,
  MessageSquareHeart,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { usePhoenix } from "@/context/PhoenixContext";
import { canAccessJobDiscovery, getActiveStudent } from "@/lib/studentHelpers";
import { UserRole } from "@/types/phoenix";

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
}

type StudentGroupId = "learning" | "projects" | "career";

interface StudentGroupSubItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  matchPaths?: string[];
}

interface StudentNavGroup {
  id: StudentGroupId;
  label: string;
  icon: React.ReactNode;
  items: StudentGroupSubItem[];
}

const STUDENT_NAV_GROUPS: StudentNavGroup[] = [
  {
    id: "learning",
    label: "My Learning",
    icon: <TrendingUp className="h-4 w-4 shrink-0" />,
    items: [
      {
        label: "Learning Journey",
        href: "/student/journey",
        icon: <TrendingUp className="h-3.5 w-3.5 shrink-0" />,
      },
      {
        label: "My Skills & Interests",
        href: "/student/skills",
        icon: <Target className="h-3.5 w-3.5 shrink-0" />,
        matchPaths: ["/student/skills", "/student/interests"],
      },
      {
        label: "Certificates",
        href: "/student/certificates",
        icon: <Award className="h-3.5 w-3.5 shrink-0" />,
      },
    ],
  },
  {
    id: "projects",
    label: "Projects",
    icon: <FolderKanban className="h-4 w-4 shrink-0" />,
    items: [
      {
        label: "Explore Project Library",
        href: "/student/projects",
        icon: <BookOpen className="h-3.5 w-3.5 shrink-0" />,
      },
      {
        label: "My Projects & Submissions",
        href: "/student/my-projects",
        icon: <FolderKanban className="h-3.5 w-3.5 shrink-0" />,
        matchPaths: ["/student/my-projects", "/student/submit"],
      },
    ],
  },
  {
    id: "career",
    label: "AI Career Guidance",
    icon: <Sparkles className="h-4 w-4 shrink-0" />,
    items: [
      {
        label: "Career Discovery",
        href: "/student/careers",
        icon: <Briefcase className="h-3.5 w-3.5 shrink-0" />,
      },
      {
        label: "Skill Gap Analysis",
        href: "/student/skill-gap",
        icon: <BarChart3 className="h-3.5 w-3.5 shrink-0" />,
      },
      {
        label: "AI Feedback",
        href: "/student/ai-feedback",
        icon: <Sparkles className="h-3.5 w-3.5 shrink-0" />,
      },
      {
        label: "Career Prep & Courses",
        href: "/student/recommendations",
        icon: <GraduationCap className="h-3.5 w-3.5 shrink-0" />,
      },
    ],
  },
];

function isStudentPathMatch(pathname: string, targets: string[]): boolean {
  return targets.some((t) => pathname === t || pathname.startsWith(`${t}/`));
}

function getActiveStudentGroup(pathname: string): StudentGroupId | null {
  for (const group of STUDENT_NAV_GROUPS) {
    if (
      group.items.some((sub) =>
        isStudentPathMatch(pathname, sub.matchPaths ?? [sub.href])
      )
    ) {
      return group.id;
    }
  }
  return null;
}

function StudentSidebarNav({
  pathname,
  showJobDiscovery,
  onNavigate,
}: {
  pathname: string;
  showJobDiscovery: boolean;
  onNavigate: () => void;
}) {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const active = getActiveStudentGroup(pathname);
    return active ? { [active]: true } : {};
  });

  useEffect(() => {
    const active = getActiveStudentGroup(pathname);
    if (active) {
      setOpenGroups((prev) => (prev[active] ? prev : { ...prev, [active]: true }));
    }
  }, [pathname]);

  const toggleGroup = (id: StudentGroupId) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderTopLink = (href: string, label: string, icon: React.ReactNode) => {
    const active =
      href === "/student"
        ? pathname === "/student"
        : isStudentPathMatch(pathname, [href]);
    return (
      <Link
        key={href}
        href={href}
        onClick={onNavigate}
        className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
          active
            ? "bg-phoenix-50 text-phoenix-700 border border-phoenix-200 shadow-sm"
            : "text-navy-700 hover:bg-lavender-50 hover:text-phoenix-700"
        }`}
      >
        <span className={active ? "text-phoenix-600" : "text-navy-400"}>{icon}</span>
        <span className="truncate">{label}</span>
      </Link>
    );
  };

  return (
    <div className="space-y-1">
      {renderTopLink("/student", "Overview", <LayoutDashboard className="h-4 w-4 shrink-0" />)}

      {STUDENT_NAV_GROUPS.map((group) => {
        const isGroupActive = group.items.some((sub) =>
          isStudentPathMatch(pathname, sub.matchPaths ?? [sub.href])
        );
        const isOpen = Boolean(openGroups[group.id]);
        return (
          <div key={group.id} className="space-y-0.5">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggleGroup(group.id)}
              className={`w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
                isGroupActive
                  ? "bg-phoenix-50/90 text-phoenix-800 border border-phoenix-200"
                  : "text-navy-700 hover:bg-lavender-50 hover:text-phoenix-700"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className={isGroupActive ? "text-phoenix-600" : "text-navy-400"}>
                  {group.icon}
                </span>
                <span className="truncate">{group.label}</span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-navy-400 transition-transform duration-150 ${
                  isOpen ? "rotate-180 text-phoenix-600" : ""
                }`}
              />
            </button>
            {isOpen && (
              <div className="ml-3.5 pl-3 border-l border-phoenix-100 space-y-0.5 py-0.5">
                {group.items.map((sub) => {
                  const subActive = isStudentPathMatch(pathname, sub.matchPaths ?? [sub.href]);
                  return (
                    <Link
                      key={sub.href}
                      href={sub.href}
                      onClick={onNavigate}
                      className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold transition-all ${
                        subActive
                          ? "bg-phoenix-gradient text-white shadow-sm"
                          : "text-navy-600 hover:bg-lavender-50 hover:text-phoenix-700"
                      }`}
                    >
                      <span className={subActive ? "text-white" : "text-navy-400"}>
                        {sub.icon}
                      </span>
                      <span className="truncate">{sub.label}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {renderTopLink(
        "/student/higher-ed",
        "Higher Education",
        <Layers className="h-4 w-4 shrink-0" />
      )}
      {renderTopLink(
        "/student/industry",
        "Industry & Mentors",
        <Building2 className="h-4 w-4 shrink-0" />
      )}
      {showJobDiscovery &&
        renderTopLink(
          "/student/jobs",
          "Job Discovery",
          <Send className="h-4 w-4 shrink-0" />
        )}
      {renderTopLink(
        "/student/portfolio",
        "My Portfolio",
        <FileCheck2 className="h-4 w-4 shrink-0" />
      )}

      <div className="my-2 border-t border-phoenix-100" />
      {renderTopLink(
        "/student/settings",
        "Profile & Settings",
        <Settings className="h-4 w-4 shrink-0" />
      )}
    </div>
  );
}

const ROLE_NAVS: Record<UserRole, NavItem[]> = {
  student: [
    { label: "Overview", href: "/student", icon: <LayoutDashboard className="h-4 w-4" /> },
    { label: "Learning Journey", href: "/student/journey", icon: <TrendingUp className="h-4 w-4" /> },
    { label: "My Skills & Interests", href: "/student/skills", icon: <Target className="h-4 w-4" /> },
    { label: "Certificates", href: "/student/certificates", icon: <Award className="h-4 w-4" /> },
    { label: "Explore Project Library", href: "/student/projects", icon: <BookOpen className="h-4 w-4" /> },
    { label: "My Projects & Submissions", href: "/student/my-projects", icon: <FolderKanban className="h-4 w-4" /> },
    { label: "Career Discovery", href: "/student/careers", icon: <Briefcase className="h-4 w-4" /> },
    { label: "Skill Gap Analysis", href: "/student/skill-gap", icon: <BarChart3 className="h-4 w-4" /> },
    { label: "AI Feedback", href: "/student/ai-feedback", icon: <Sparkles className="h-4 w-4" /> },
    { label: "Career Prep & Courses", href: "/student/recommendations", icon: <GraduationCap className="h-4 w-4" /> },
    { label: "Higher Education", href: "/student/higher-ed", icon: <Layers className="h-4 w-4" /> },
    { label: "Industry & Mentors", href: "/student/industry", icon: <Building2 className="h-4 w-4" /> },
    { label: "Job Discovery", href: "/student/jobs", icon: <Send className="h-4 w-4" /> },
    { label: "My Portfolio", href: "/student/portfolio", icon: <FileCheck2 className="h-4 w-4" /> },
    { label: "Profile & Settings", href: "/student/settings", icon: <Settings className="h-4 w-4" /> },
  ],
  teacher: [
    { label: "Overview", href: "/teacher", icon: <LayoutDashboard className="h-4 w-4" /> },
    { label: "Student Management", href: "/teacher/students", icon: <Users className="h-4 w-4" /> },
    { label: "Project Assignments", href: "/teacher/assignments", icon: <FolderKanban className="h-4 w-4" /> },
    { label: "Submissions & Grading", href: "/teacher/submissions", icon: <FileCheck2 className="h-4 w-4" /> },
    { label: "Class Analytics", href: "/teacher/analytics", icon: <BarChart3 className="h-4 w-4" /> },
    { label: "Feedback History", href: "/teacher/feedback", icon: <MessageSquareHeart className="h-4 w-4" /> },
    { label: "Parent Messages", href: "/teacher/messages", icon: <Mail className="h-4 w-4" /> },
  ],
  parent: [
    { label: "Overview", href: "/parent", icon: <LayoutDashboard className="h-4 w-4" /> },
    { label: "Child Development", href: "/parent/development", icon: <TrendingUp className="h-4 w-4" /> },
    { label: "Project Progress", href: "/parent/projects", icon: <FolderKanban className="h-4 w-4" /> },
    { label: "Skills & Interests", href: "/parent/skills", icon: <Target className="h-4 w-4" /> },
    { label: "Teacher Feedback", href: "/parent/feedback", icon: <MessageSquareHeart className="h-4 w-4" /> },
    { label: "Message Teacher", href: "/parent/messages", icon: <Mail className="h-4 w-4" /> },
    { label: "Career Exploration", href: "/parent/careers", icon: <Compass className="h-4 w-4" /> },
    { label: "Annual Report", href: "/parent/report", icon: <Award className="h-4 w-4" /> },
  ],
  counsellor: [
    { label: "Overview", href: "/counsellor", icon: <LayoutDashboard className="h-4 w-4" /> },
    { label: "Student Profiles", href: "/counsellor/students", icon: <Users className="h-4 w-4" /> },
    { label: "Interest & Skill Check", href: "/counsellor/assessments", icon: <Target className="h-4 w-4" /> },
    { label: "Stream Exploration", href: "/counsellor/streams", icon: <Layers className="h-4 w-4" /> },
    { label: "Career Pathways", href: "/counsellor/careers", icon: <Compass className="h-4 w-4" /> },
    { label: "Guidance Meetings", href: "/counsellor/meetings", icon: <Calendar className="h-4 w-4" /> },
    { label: "Development Reports", href: "/counsellor/reports", icon: <FileCheck2 className="h-4 w-4" /> },
  ],
  admin: [
    { label: "Institution Overview", href: "/admin", icon: <LayoutDashboard className="h-4 w-4" /> },
    { label: "Student Management", href: "/admin/students", icon: <Users className="h-4 w-4" /> },
    { label: "Teacher Management", href: "/admin/teachers", icon: <UserCheck className="h-4 w-4" /> },
    { label: "Academic Structure", href: "/admin/structure", icon: <Layers className="h-4 w-4" /> },
    { label: "Project Management", href: "/admin/projects", icon: <BookOpen className="h-4 w-4" /> },
    { label: "Performance Analytics", href: "/admin/analytics", icon: <BarChart3 className="h-4 w-4" /> },
    { label: "Settings & Data", href: "/admin/settings", icon: <Settings className="h-4 w-4" /> },
  ],
  recruiter: [
    { label: "Company Overview", href: "/recruiter", icon: <LayoutDashboard className="h-4 w-4" /> },
    { label: "Job Management", href: "/recruiter/jobs", icon: <Briefcase className="h-4 w-4" /> },
    { label: "Candidate Discovery", href: "/recruiter/candidates", icon: <Users className="h-4 w-4" /> },
    { label: "Applications", href: "/recruiter/applications", icon: <FileCheck2 className="h-4 w-4" /> },
    { label: "Interview Management", href: "/recruiter/interviews", icon: <Calendar className="h-4 w-4" /> },
  ],
};

const ROLE_LABELS: Record<UserRole, string> = {
  student: "Student Portal",
  teacher: "Teacher Portal",
  parent: "Parent Portal",
  counsellor: "Counsellor Portal",
  admin: "Institution Admin",
  recruiter: "Recruiter Portal",
};

export function PortalShell({
  role,
  children,
}: {
  role: UserRole;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const reduce = useReducedMotion();
  const {
    db,
    session,
    isHydrated,
    syncStatus,
    persistenceBackend,
    quickLoginRole,
    logout,
    markNotificationRead,
    dismissNotification,
    markAllNotificationsRead,
  } = usePhoenix();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [switchingRole, setSwitchingRole] = useState(false);
  const [, setStudentPreviewTick] = useState(0);

  useEffect(() => {
    const handleStudentChange = () => setStudentPreviewTick((t) => t + 1);
    window.addEventListener("phoenix-active-student-change", handleStudentChange);
    window.addEventListener("storage", handleStudentChange);
    return () => {
      window.removeEventListener("phoenix-active-student-change", handleStudentChange);
      window.removeEventListener("storage", handleStudentChange);
    };
  }, []);

  const activeAccount =
    (session?.role === role
      ? db.accounts.find((a) => a.id === session.accountId)
      : undefined) ??
    db.accounts.find((a) => a.role === role) ??
    db.accounts[0];

  const roleNotifications = db.notifications.filter(
    (n) =>
      (n.recipientRole === role || n.recipientRole === "all") &&
      (!n.recipientProfileId ||
        !activeAccount?.linkedProfileId ||
        n.recipientProfileId === activeAccount.linkedProfileId)
  );
  const unreadCount = roleNotifications.filter((n) => !n.read).length;

  const activeStudent = role === "student" ? getActiveStudent(db, session) : null;
  const showJobDiscovery = role === "student" ? canAccessJobDiscovery(activeStudent) : false;
  const navItems = role === "student" ? [] : ROLE_NAVS[role];

  const handleSwitchRole = async (targetRole: UserRole) => {
    setSwitchingRole(true);
    router.prefetch(`/${targetRole}`);
    try {
      const nextSession = await quickLoginRole(targetRole);
      if (nextSession) {
        router.push(`/${targetRole}`);
        return;
      }
      setSwitchingRole(false);
    } catch {
      setSwitchingRole(false);
    }
  };

  if (!isHydrated || switchingRole) {
    return (
      <div className="min-h-screen bg-lavender-50 flex items-center justify-center p-6">
        <div className="rounded-2xl border border-phoenix-200 bg-white px-6 py-4 shadow-card flex items-center gap-3 text-xs font-semibold text-navy">
          <span className="h-2.5 w-2.5 rounded-full bg-phoenix-600 animate-ping" />
          <span>{switchingRole ? "Switching Demo Portal..." : "Loading Project Phoenix Portal..."}</span>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-lavender-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-3xl border border-phoenix-200 bg-white p-8 shadow-card text-center space-y-4">
          <div className="h-12 w-12 rounded-2xl bg-phoenix-100 text-phoenix-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-navy font-display">Sign In Required</h1>
          <p className="text-xs text-navy-600 leading-relaxed">
            Your session expired or you are not signed in. Please sign in to access the {ROLE_LABELS[role]}.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link href="/login" className="rounded-xl bg-phoenix-gradient px-5 py-2.5 text-xs font-bold text-white">
              Go to Sign In
            </Link>
            <Link href="/register" className="rounded-xl border border-phoenix-200 px-5 py-2.5 text-xs font-bold text-navy">
              Create Account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (session && session.role !== role && !switchingRole) {
    return (
      <div className="min-h-screen bg-lavender-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-3xl border border-rose-200 bg-white p-8 shadow-card text-center space-y-4">
          <div className="h-12 w-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-navy font-display">Access Restricted</h1>
          <p className="text-xs text-navy-600 leading-relaxed">
            You are signed in as <strong>{session.name}</strong> ({session.role}). Your role does not have permission to view the <strong>{ROLE_LABELS[role]}</strong>.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link
              href={`/${session.role}`}
              className="rounded-xl bg-phoenix-gradient px-5 py-2.5 text-xs font-bold text-white"
            >
              Return to My {session.role} Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-phoenix-100">
      <div className="p-5 border-b border-phoenix-100">
        <Link href="/" className="flex items-center gap-2.5 group">
          <div className="h-9 w-9 rounded-xl bg-phoenix-gradient flex items-center justify-center text-white font-bold shadow-sm">
            P
          </div>
          <div>
            <p className="text-sm font-extrabold tracking-tight text-navy font-display">
              PROJECT PHOENIX
            </p>
            <p className="text-[11px] font-medium text-phoenix-600">{ROLE_LABELS[role]}</p>
          </div>
        </Link>
      </div>

      <nav aria-label="Portal Navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {role === "student" && (
          <StudentSidebarNav
            pathname={pathname}
            showJobDiscovery={showJobDiscovery}
            onNavigate={() => setMobileOpen(false)}
          />
        )}
        {navItems.map((item) => {
          const isActive =
            item.href === `/${role}`
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                isActive ? "text-phoenix-800 font-semibold" : "text-navy-600 hover:text-navy hover:bg-lavender-50"
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId={`activeNav-${role}`}
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                  className="absolute inset-0 rounded-xl bg-phoenix-100/90 border border-phoenix-200/70 -z-0"
                />
              )}
              <span className="relative z-10">{item.icon}</span>
              <span className="relative z-10 truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-4 border-t border-phoenix-100 bg-lavender-50/60 space-y-2.5">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-full bg-phoenix-gradient text-white text-xs font-bold flex items-center justify-center shrink-0">
            {activeAccount?.avatarInitials ?? "PX"}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-navy truncate">{activeAccount?.name}</p>
            <p className="text-[11px] text-navy-500 truncate">{activeAccount?.title}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/"
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-phoenix-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:bg-phoenix-50"
          >
            <Home className="h-3.5 w-3.5" />
            Landing
          </Link>
          <button
            type="button"
            onClick={async () => {
              await logout();
              router.push("/login");
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-phoenix-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-lavender-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 bg-phoenix-950/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ duration: 0.22 }}
              className="relative z-10 w-72 h-full"
            >
              {SidebarContent}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-md border-b border-phoenix-100 px-4 sm:px-8 py-3 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-xl border border-phoenix-200 p-2 text-navy hover:bg-phoenix-50"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden sm:flex items-center gap-2 rounded-full bg-phoenix-50 border border-phoenix-200 px-3 py-1 text-xs font-medium text-phoenix-800">
              <span
                className={`h-2 w-2 rounded-full ${
                  persistenceBackend === "unconfigured"
                    ? "bg-rose-500"
                    : syncStatus === "live"
                      ? "bg-emerald-500 animate-pulse"
                      : "bg-amber-500"
                }`}
              />
              <ShieldCheck className="h-3.5 w-3.5 text-phoenix-600" />
              <span>
                {persistenceBackend === "supabase-postgres"
                  ? "Supabase Live"
                  : persistenceBackend === "unconfigured"
                    ? "DB Unconfigured"
                    : "Dev Sync"}{" "}
                · {session && !session.isDemo ? session.email : "Demo Session"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {session?.isDemo && (
              <div className="flex items-center gap-1.5 rounded-xl border border-phoenix-200 bg-phoenix-50/70 px-2.5 py-1">
                <label
                  htmlFor="quick-role-switch"
                  className="hidden md:inline text-[11px] font-bold text-phoenix-700 whitespace-nowrap"
                >
                  Demo View:
                </label>
                <select
                  id="quick-role-switch"
                  value={role}
                  disabled={switchingRole}
                  onChange={(e) => handleSwitchRole(e.target.value as UserRole)}
                  className="rounded-lg border border-phoenix-200 bg-white px-2.5 py-1 text-xs font-semibold text-navy-800 focus:outline-none focus:ring-2 focus:ring-phoenix-500 disabled:opacity-60"
                >
                  <option value="student">Student (Aarav)</option>
                  <option value="teacher">Teacher (Meera)</option>
                  <option value="parent">Parent (Rajesh)</option>
                  <option value="counsellor">Counsellor (Kavita)</option>
                  <option value="recruiter">Company / Recruiter (NovaPay)</option>
                  <option value="admin">Institution Admin (Vikram)</option>
                </select>
              </div>
            )}

            {/* Notification Center Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative rounded-xl border border-phoenix-200 bg-white p-2 text-navy-700 hover:bg-phoenix-50 transition"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 min-w-[16px] rounded-full bg-phoenix-600 px-1 text-[10px] font-bold text-white flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    transition={{ duration: 0.16 }}
                    className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-phoenix-200 bg-white shadow-2xl overflow-hidden z-50"
                  >
                    <div className="px-4 py-3 bg-lavender-50 border-b border-phoenix-100 flex items-center justify-between">
                      <span className="text-xs font-bold text-navy uppercase tracking-wider">
                        Notifications ({unreadCount} unread)
                      </span>
                      <button
                        type="button"
                        onClick={() => markAllNotificationsRead(role)}
                        className="text-xs font-semibold text-phoenix-700 hover:underline inline-flex items-center gap-1"
                      >
                        <Check className="h-3 w-3" />
                        Mark all read
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-phoenix-100">
                      {roleNotifications.length === 0 ? (
                        <p className="p-6 text-center text-xs text-navy-500">
                          You are all caught up!
                        </p>
                      ) : (
                        roleNotifications.map((n) => (
                          <div
                            key={n.id}
                            className={`p-3.5 flex items-start gap-2.5 ${
                              n.read ? "bg-white" : "bg-phoenix-50/50"
                            }`}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                {!n.read && (
                                  <span className="h-2 w-2 rounded-full bg-phoenix-600 shrink-0" />
                                )}
                                <p className="text-xs font-bold text-navy truncate">{n.title}</p>
                              </div>
                              <p className="text-xs text-navy-600 mt-0.5 leading-relaxed">
                                {n.message}
                              </p>
                              <div className="flex items-center gap-3 mt-1.5">
                                {n.actionHref && (
                                  <Link
                                    href={n.actionHref}
                                    onClick={() => {
                                      markNotificationRead(n.id);
                                      setNotifOpen(false);
                                    }}
                                    className="text-[11px] font-semibold text-phoenix-700 hover:underline"
                                  >
                                    Open
                                  </Link>
                                )}
                                {!n.read && (
                                  <button
                                    type="button"
                                    onClick={() => markNotificationRead(n.id)}
                                    className="text-[11px] text-navy-500 hover:text-navy"
                                  >
                                    Mark read
                                  </button>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => dismissNotification(n.id)}
                              className="text-navy-400 hover:text-rose-600 p-1 rounded"
                              aria-label="Dismiss"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        {/* Page Content with subtle transition */}
        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {!isHydrated ? (
            <div className="rounded-2xl border border-phoenix-100 bg-white p-10 text-center text-xs font-semibold text-navy-500">
              Loading your Project Phoenix workspace...
            </div>
          ) : (
            <motion.div
              key={pathname}
              initial={reduce ? { opacity: 1 } : { opacity: 0.92 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.1 }}
              className="space-y-6"
            >
              {children}
            </motion.div>
          )}
        </main>
      </div>
    </div>
  );
}
