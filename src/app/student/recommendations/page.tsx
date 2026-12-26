"use client";

import React, { useState } from "react";
import { BookOpen, CheckCircle2, FileText, MessageSquare, Mic, Sparkles } from "lucide-react";
import { PortalShell } from "@/components/layout/PortalShell";
import { EmptyState, PageHeader } from "@/components/ui/PhoenixUI";
import { CareerGuidanceTabs } from "@/components/student/SectionTabs";
import { AnimatedProgressBar, HoverLiftCard } from "@/components/ui/MotionPrimitives";
import { usePhoenix } from "@/context/PhoenixContext";
import { getActiveStudent } from "@/lib/studentHelpers";

const RECOMMENDED_COURSES = [
  {
    id: "course-sql-window",
    title: "SQL Window Functions & Cohort Analytics",
    provider: "Phoenix Skill Studio",
    duration: "4 Hours",
    focus: "SQL",
  },
  {
    id: "course-exec-story",
    title: "Executive Data Storytelling & Chart Design",
    provider: "Phoenix Communication Lab",
    duration: "3 Hours",
    focus: "Data Visualization",
  },
  {
    id: "course-stats-ab",
    title: "Applied Statistics & Experimental Hypothesis Testing",
    provider: "Phoenix STEM Track",
    duration: "5 Hours",
    focus: "Statistics",
  },
];

const APTITUDE_QUESTIONS = [
  {
    q: "A school water tank saves 420 liters/day at ₹0.12/L total pumping & water cost. Roughly how many days to recover a ₹3,850 IoT build?",
    options: ["~45 days", "~76 days", "~125 days"],
    correctIdx: 1,
  },
  {
    q: "In a SQL orders table, which clause filters grouped aggregate results (e.g. COUNT(*) > 5)?",
    options: ["WHERE", "HAVING", "ORDER BY"],
    correctIdx: 1,
  },
];

export default function StudentRecommendationsPage() {
  const { db, updateCareerPrep } = usePhoenix();
  const student = getActiveStudent(db);

  const prep = (student
    ? db.careerPrep.find((c) => c.studentId === student.id)
    : undefined) ?? {
    studentId: student?.id ?? "",
    completedAssessments: [],
    completedMockInterviews: 0,
    aptitudeScore: 76,
    communicationScore: 78,
    completedCourseIds: [],
    resumeSummary: student?.bio ?? "",
  };

  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [mockPromptIdx, setMockPromptIdx] = useState(0);
  const [mockAnswer, setMockAnswer] = useState("");
  const [resumeText, setResumeText] = useState(prep.resumeSummary ?? student?.bio ?? "");

  if (!student) {
    return (
      <PortalShell role="student">
        <EmptyState
          icon={<BookOpen className="h-6 w-6" />}
          title="Student profile loading"
          description="Career preparation recommendations will appear once your profile finishes loading."
        />
      </PortalShell>
    );
  }

  const mockQuestions = [
    "Walk me through a practical project where your initial assumption was wrong—how did data change your design?",
    "Explain how you balanced cost, user friction, and reliability in your favorite Phoenix build.",
  ];

  const handleToggleCourse = (courseId: string) => {
    const has = prep.completedCourseIds.includes(courseId);
    const completedCourseIds = has
      ? prep.completedCourseIds.filter((id) => id !== courseId)
      : [...prep.completedCourseIds, courseId];
    updateCareerPrep(student.id, { completedCourseIds });
  };

  const handleSubmitAptitude = () => {
    let correct = 0;
    APTITUDE_QUESTIONS.forEach((q, idx) => {
      if (quizAnswers[idx] === q.correctIdx) correct += 1;
    });
    const score = Math.round(65 + (correct / APTITUDE_QUESTIONS.length) * 35);
    setQuizSubmitted(true);
    updateCareerPrep(student.id, {
      aptitudeScore: score,
      completedAssessments: Array.from(
        new Set([...prep.completedAssessments, "Quantitative & Analytical Readiness"])
      ),
    });
  };

  const handleCompleteMock = () => {
    if (mockAnswer.trim().length < 20) return;
    const commBonus = mockAnswer.trim().length > 80 ? 4 : 2;
    updateCareerPrep(student.id, {
      completedMockInterviews: prep.completedMockInterviews + 1,
      communicationScore: Math.min(98, prep.communicationScore + commBonus),
    });
    setMockAnswer("");
    setMockPromptIdx((i) => (i + 1) % mockQuestions.length);
  };

  return (
    <PortalShell role="student">
      <PageHeader
        badge="Stage 5 Readiness Suite"
        title="Career Prep & Courses"
        description="Close skill gaps with micro-courses, aptitude drills, communication mock interviews, and verified resume preparation."
      />

      <CareerGuidanceTabs />

      <div className="grid md:grid-cols-3 gap-5">
        <HoverLiftCard className="p-5 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-navy-500">Aptitude Readiness</p>
          <p className="text-2xl font-extrabold text-navy">{prep.aptitudeScore}%</p>
          <AnimatedProgressBar value={prep.aptitudeScore} heightClass="h-2" />
        </HoverLiftCard>
        <HoverLiftCard className="p-5 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-navy-500">Communication Score</p>
          <p className="text-2xl font-extrabold text-navy">{prep.communicationScore}%</p>
          <AnimatedProgressBar value={prep.communicationScore} heightClass="h-2" />
        </HoverLiftCard>
        <HoverLiftCard className="p-5 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-navy-500">Mock Interviews Done</p>
          <p className="text-2xl font-extrabold text-phoenix-700">{prep.completedMockInterviews}</p>
          <p className="text-xs text-navy-600">{prep.completedCourseIds.length} micro-courses completed</p>
        </HoverLiftCard>
      </div>

      {/* Recommended Courses */}
      <HoverLiftCard className="p-6 space-y-4">
        <h2 className="text-base font-bold text-navy flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-phoenix-600" />
          Recommended Skill-Gap Courses & Practical Exercises
        </h2>
        <div className="grid md:grid-cols-3 gap-4">
          {RECOMMENDED_COURSES.map((course) => {
            const done = prep.completedCourseIds.includes(course.id);
            return (
              <div
                key={course.id}
                className="rounded-xl border border-phoenix-100 bg-lavender-50/70 p-4 flex flex-col justify-between space-y-3"
              >
                <div>
                  <span className="text-[11px] font-bold text-phoenix-700">
                    Closes Gap: {course.focus}
                  </span>
                  <h3 className="text-sm font-bold text-navy mt-1">{course.title}</h3>
                  <p className="text-xs text-navy-500 mt-1">
                    {course.provider} · {course.duration}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleCourse(course.id)}
                  className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                    done
                      ? "bg-emerald-600 text-white"
                      : "bg-white border border-phoenix-200 text-phoenix-800 hover:bg-phoenix-50"
                  }`}
                >
                  {done ? "✓ Completed" : "Mark Exercise Complete"}
                </button>
              </div>
            );
          })}
        </div>
      </HoverLiftCard>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Aptitude Assessment */}
        <HoverLiftCard className="p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-phoenix-600" />
            Quick Aptitude & Analytical Drill
          </h2>
          <div className="space-y-4">
            {APTITUDE_QUESTIONS.map((item, qIdx) => (
              <div key={item.q} className="space-y-2">
                <p className="text-xs font-bold text-navy">
                  {qIdx + 1}. {item.q}
                </p>
                <div className="flex flex-wrap gap-2">
                  {item.options.map((opt, oIdx) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setQuizAnswers((p) => ({ ...p, [qIdx]: oIdx }))}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                        quizAnswers[qIdx] === oIdx
                          ? "bg-phoenix-600 text-white border-phoenix-600"
                          : "bg-lavender-50 border-phoenix-100 text-navy-700"
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleSubmitAptitude}
            className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
          >
            Score Aptitude Drill
          </button>
          {quizSubmitted && (
            <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4" />
              Saved updated Aptitude Readiness ({prep.aptitudeScore}%) locally.
            </p>
          )}
        </HoverLiftCard>

        {/* Mock Interview & Communication Training */}
        <HoverLiftCard className="p-6 space-y-4">
          <h2 className="text-base font-bold text-navy flex items-center gap-2">
            <Mic className="h-4 w-4 text-phoenix-600" />
            Mock Interview & Communication Simulator
          </h2>
          <div className="rounded-xl bg-phoenix-50 border border-phoenix-100 p-3.5 text-xs font-semibold text-navy">
            Prompt: &ldquo;{mockQuestions[mockPromptIdx]}&rdquo;
          </div>
          <textarea
            rows={4}
            value={mockAnswer}
            onChange={(e) => setMockAnswer(e.target.value)}
            placeholder="Structure your STAR response (Situation, Task, Action, Measurable Result)..."
            className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 p-3 text-xs text-navy"
          />
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-navy-500 flex items-center gap-1">
              <MessageSquare className="h-3.5 w-3.5" />
              Min 20 characters to log practice
            </span>
            <button
              type="button"
              onClick={handleCompleteMock}
              className="rounded-xl bg-phoenix-gradient px-4 py-2 text-xs font-bold text-white"
            >
              Submit Mock Response
            </button>
          </div>
        </HoverLiftCard>
      </div>

      {/* Resume Preparation */}
      <HoverLiftCard className="p-6 space-y-3">
        <h2 className="text-base font-bold text-navy flex items-center gap-2">
          <FileText className="h-4 w-4 text-phoenix-600" />
          Resume & Portfolio Headline Builder
        </h2>
        <textarea
          rows={3}
          value={resumeText}
          onChange={(e) => setResumeText(e.target.value)}
          className="w-full rounded-xl border border-phoenix-200 bg-lavender-50/40 p-3 text-xs text-navy"
        />
        <button
          type="button"
          onClick={() =>
            updateCareerPrep(student.id, {
              resumeSummary: resumeText,
              resumeUpdatedAt: new Date().toISOString().slice(0, 10),
            })
          }
          className="rounded-xl border border-phoenix-200 bg-phoenix-50 px-4 py-2 text-xs font-bold text-phoenix-800 hover:bg-phoenix-100"
        >
          Save Resume Summary
        </button>
      </HoverLiftCard>
    </PortalShell>
  );
}
