# PROJECT PHOENIX

**Tagline:** *Discover. Develop. Demonstrate. Become.*

Project Phoenix is an interactive, responsive web application demonstrating an AI-powered continuous student development, career discovery, and consent-based employment ecosystem spanning **Class 6 through Graduation and Employment**.

---

## Tech Stack

- **Framework:** Next.js (App Router), React 19, TypeScript
- **Styling & Motion:** Tailwind CSS, Framer Motion (respects `prefers-reduced-motion`)
- **Icons & Charts:** Lucide React, Recharts
- **Validation:** React Hook Form + Zod
- **Persistence:** Browser `localStorage` via `PhoenixRepository` (with JSON export/import, corrupted-data recovery, and one-click Reset Demo Data) plus an optional `SupabasePersistenceAdapter` scaffold in `src/services/supabaseAdapter.ts`

---

## Setup & Run Instructions

```bash
# 1. Install dependencies
npm install

# 2. Run the development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

To run a production build locally:

```bash
npm run build
npm run start
```

---

## Demo Authentication Credentials

> **Note:** Authentication is a **demonstration role switcher** backed by browser `localStorage`, not production security.

Password for all demo accounts: **`Phoenix123`**

| Role | Demo Email | Default Profile |
| --- | --- | --- |
| **Student** | `student@phoenix.demo` | Aarav Sharma (Class 10, Phoenix International School) |
| **Teacher** | `teacher@phoenix.demo` | Meera Nair (Lead STEM & Innovation Mentor) |
| **Parent** | `parent@phoenix.demo` | Rajesh Sharma (Parent of Aarav Sharma) |
| **Counsellor** | `counsellor@phoenix.demo` | Dr. Kavita Rao (Academic & Career Guidance Counsellor) |
| **Administrator** | `admin@phoenix.demo` | Vikramaditya Sen (Institution Director) |
| **Recruiter** | `recruiter@phoenix.demo` | Neha Kapoor (NovaPay Labs) |

---

## Completed Modules & Portals

- **Landing & Public Explorers (`/`, `/explore`, `/login`):** Animated 6-stage Class 6-to-Employment journey, stakeholder ecosystem tabs, full curriculum explorer, and role-based demo login.
- **Student Portal (`/student/*`):** Overview, My Learning Journey (with Stage 2 Stream Exploration), 29-project Library (search/filter/sort/bookmark), Project Briefs & Interactive Milestones, Draft & Submit Project, 5-stage AI Feedback Center, Skills Matrix, Interests Profile, Career Discovery (11 categories), Skill Gap Analysis, Career Prep & Mock Interviews, Higher Ed Specializations, Industry Challenges & Mentorship, Consent-gated Job Discovery, Verified Portfolio, Certificates, and Profile/Data Settings.
- **Teacher Portal (`/teacher/*`):** Overview, Student Roster, Project Assignment Form, Submission Queue & AI Review/Final Grading (updates student skills, certificates, timeline, and parent reports upon approval), Class Analytics, and Feedback History.
- **Parent Portal (`/parent/*`):** Overview, Child Development Timeline, Project Progress, Skills & Interests, Teacher Feedback, Career Exploration, and Annual Development Report (strictly excludes private counsellor notes).
- **Counsellor Portal (`/counsellor/*`):** Overview, Student Profiles with protected private counsellor notes, Interest & Skill Assessments, Non-Coercive Stream Exploration, Career Pathways, Guidance Meeting Scheduler, and Development Reports.
- **Institution Admin Portal (`/admin/*`):** Overview, Student & Teacher Management, Academic Structure, Project Brief Creation, Recharts Performance Analytics, and JSON Export/Import/Reset controls.
- **Company & Recruiter Portal (`/recruiter/*`):** Overview, Job Management, Consent-Based Candidate Discovery (strictly blocks school-age Class 6–12 profiles and opted-out adults), Candidate Portfolio & Match Reports, Application Pipeline, and Demo Interview Management.

---

## Clearly Labelled Demo Simulations

- **AI Evaluation Engine (`src/services/aiEvaluationService.ts`):** Uses deterministic text-and-milestone rubric logic (no paid LLM API key required). Every AI score is transparently marked **Provisional** until reviewed and finalized by a human teacher.
- **Local Persistence (`src/services/phoenixRepository.ts`):** Stores edits in browser `localStorage` for competition demonstration portability.

---

## Deployment Instructions (Vercel / Static Host)

1. Push the repository to GitHub/GitLab.
2. Import into **Vercel** (zero-config Next.js App Router detection).
3. No mandatory environment variables or database credentials are needed for the demonstration build.
4. *(Optional)* To wire Supabase later, implement the methods in `src/services/supabaseAdapter.ts` and configure `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
