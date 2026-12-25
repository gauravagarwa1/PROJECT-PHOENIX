import { describe, expect, it } from "vitest";
import { canAccessJobDiscovery } from "@/lib/studentHelpers";
import {
  getActiveStudentGroup,
  getStudentTopLevelSidebarLabels,
  isStudentPathMatch,
  STUDENT_NAV_GROUPS_CONFIG,
} from "@/lib/studentNavigation";

describe("Student Portal Navigation Organization & Child Safety", () => {
  it("keeps exactly 8 top-level sidebar sections for school-age students below Class 12", () => {
    const labels = getStudentTopLevelSidebarLabels(false);
    expect(labels).toHaveLength(8);
    expect(labels).toEqual([
      "Overview",
      "My Learning",
      "Projects",
      "AI Career Guidance",
      "Higher Education",
      "Industry & Mentors",
      "My Portfolio",
      "Profile & Settings",
    ]);
    expect(labels).not.toContain("Job Discovery");
  });

  it("reveals Job Discovery only when student grade level is Class 12 or higher", () => {
    expect(canAccessJobDiscovery({ stageId: "stage_1_6_8", classOrYear: "Class 6" })).toBe(false);
    expect(canAccessJobDiscovery({ stageId: "stage_2_9_10", classOrYear: "Class 10" })).toBe(false);
    expect(canAccessJobDiscovery({ stageId: "stage_3_11_12", classOrYear: "Class 11" })).toBe(false);
    expect(canAccessJobDiscovery({ stageId: "stage_3_11_12", classOrYear: "Class 12" })).toBe(true);
    expect(
      canAccessJobDiscovery({ stageId: "stage_4_graduation", classOrYear: "Graduate / Early Career" })
    ).toBe(true);

    const eligibleLabels = getStudentTopLevelSidebarLabels(true);
    expect(eligibleLabels).toContain("Job Discovery");
  });

  it("organizes My Learning, Projects, and AI Career Guidance according to workflow boundaries", () => {
    const myLearning = STUDENT_NAV_GROUPS_CONFIG.find((g) => g.id === "learning");
    expect(myLearning?.items.map((i) => i.label)).toEqual([
      "Learning Journey",
      "My Skills & Interests",
      "Certificates",
    ]);

    const projects = STUDENT_NAV_GROUPS_CONFIG.find((g) => g.id === "projects");
    expect(projects?.items.map((i) => i.label)).toEqual([
      "Explore Project Library",
      "My Projects & Submissions",
    ]);

    const career = STUDENT_NAV_GROUPS_CONFIG.find((g) => g.id === "career");
    expect(career?.items.map((i) => i.label)).toEqual([
      "Career Discovery",
      "Skill Gap Analysis",
      "AI Feedback",
      "Career Prep & Courses",
    ]);
  });

  it("maps merged and nested student routes back to the correct parent sidebar group", () => {
    expect(getActiveStudentGroup("/student")).toBeNull();
    expect(getActiveStudentGroup("/student/journey")).toBe("learning");
    expect(getActiveStudentGroup("/student/skills")).toBe("learning");
    expect(getActiveStudentGroup("/student/interests")).toBe("learning");
    expect(getActiveStudentGroup("/student/certificates")).toBe("learning");

    expect(getActiveStudentGroup("/student/projects")).toBe("projects");
    expect(getActiveStudentGroup("/student/projects/proj-1")).toBe("projects");
    expect(getActiveStudentGroup("/student/my-projects")).toBe("projects");
    expect(getActiveStudentGroup("/student/submit/proj-1")).toBe("projects");

    expect(getActiveStudentGroup("/student/careers")).toBe("career");
    expect(getActiveStudentGroup("/student/skill-gap")).toBe("career");
    expect(getActiveStudentGroup("/student/ai-feedback")).toBe("career");
    expect(getActiveStudentGroup("/student/recommendations")).toBe("career");

    expect(isStudentPathMatch("/student/interests", ["/student/skills", "/student/interests"])).toBe(true);
  });
});
