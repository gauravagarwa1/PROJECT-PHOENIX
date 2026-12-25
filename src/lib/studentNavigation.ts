export type StudentGroupId = "learning" | "projects" | "career";

export interface StudentGroupSubItemConfig {
  label: string;
  href: string;
  matchPaths?: string[];
}

export interface StudentNavGroupConfig {
  id: StudentGroupId;
  label: string;
  items: StudentGroupSubItemConfig[];
}

export const STUDENT_NAV_GROUPS_CONFIG: StudentNavGroupConfig[] = [
  {
    id: "learning",
    label: "My Learning",
    items: [
      { label: "Learning Journey", href: "/student/journey" },
      {
        label: "My Skills & Interests",
        href: "/student/skills",
        matchPaths: ["/student/skills", "/student/interests"],
      },
      { label: "Certificates", href: "/student/certificates" },
    ],
  },
  {
    id: "projects",
    label: "Projects",
    items: [
      { label: "Explore Project Library", href: "/student/projects" },
      {
        label: "My Projects & Submissions",
        href: "/student/my-projects",
        matchPaths: ["/student/my-projects", "/student/submit"],
      },
    ],
  },
  {
    id: "career",
    label: "AI Career Guidance",
    items: [
      { label: "Career Discovery", href: "/student/careers" },
      { label: "Skill Gap Analysis", href: "/student/skill-gap" },
      { label: "AI Feedback", href: "/student/ai-feedback" },
      { label: "Career Prep & Courses", href: "/student/recommendations" },
    ],
  },
];

export function isStudentPathMatch(pathname: string, targets: string[]): boolean {
  return targets.some((t) => pathname === t || pathname.startsWith(`${t}/`));
}

export function getActiveStudentGroup(pathname: string): StudentGroupId | null {
  for (const group of STUDENT_NAV_GROUPS_CONFIG) {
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

export function getStudentTopLevelSidebarLabels(showJobDiscovery: boolean): string[] {
  const labels = [
    "Overview",
    ...STUDENT_NAV_GROUPS_CONFIG.map((g) => g.label),
    "Higher Education",
    "Industry & Mentors",
  ];
  if (showJobDiscovery) {
    labels.push("Job Discovery");
  }
  labels.push("My Portfolio", "Profile & Settings");
  return labels;
}
