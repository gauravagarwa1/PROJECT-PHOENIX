# PROJECT PHOENIX — Student Development & Career Discovery Prototype

**Discover. Develop. Demonstrate. Become.**

Project Phoenix is a multi-role demonstration application exploring a continuous learning and career-readiness journey from Class 6 through graduation and employment. It brings project-based learning, student submissions, provisional rubric feedback, teacher review, skill development, guidance, and consent-oriented graduate discovery into one interface.

**Live demo:** [phoenix-origin.vercel.app](https://phoenix-origin.vercel.app)  
**Source:** [github.com/gauravagarwa1/PROJECT-PHOENIX](https://github.com/gauravagarwa1/PROJECT-PHOENIX)

## Current technology

- **Framework:** Next.js 15 App Router
- **UI:** React 19, TypeScript, Tailwind CSS
- **Motion and charts:** Framer Motion, Recharts, Lucide React
- **Forms and validation:** React Hook Form, Zod
- **State:** PhoenixContext and browser localStorage
- **API:** Next.js route handlers
- **Tests:** Vitest

## Portals and product areas

- **Public landing and explorer:** six-stage learning journey, stakeholder overview, and curriculum/project browser.
- **Student portal:** project library, bookmarks, milestones, drafts and submissions, provisional feedback, skills, interests, career exploration, and portfolio records.
- **Teacher portal:** student roster, assignment, submission review, final grading, and feedback history.
- **Parent portal:** child progress, development timeline, skills/interests, teacher feedback, and reports.
- **Counsellor portal:** student guidance, stream exploration, career pathways, meetings, and reports.
- **Institution admin portal:** student/teacher management, academic structure, analytics, and JSON import/export/reset.
- **Recruiter portal:** job management and consent-oriented candidate discovery.

The demo seed data currently includes 29 projects and sample personas for each portal. Sample profiles and outcomes are illustrative demonstration records, not real students or verified institutional records.

## Demo access

The sign-in page provides six role cards and an **Instant Enter** action. Demo credentials shown in the app are:

| Role | Demo email |
|---|---|
| Student | `student@phoenix.demo` |
| Teacher | `teacher@phoenix.demo` |
| Parent | `parent@phoenix.demo` |
| Counsellor | `counsellor@phoenix.demo` |
| Administrator | `admin@phoenix.demo` |
| Recruiter | `recruiter@phoenix.demo` |

The displayed password for all seeded accounts is `Phoenix123`. These are public demo credentials. Do not reuse them or treat the role selector as production authentication.

## Student-to-teacher workflow

1. A student opens a seeded project, tracks milestones, and saves a draft or submission.
2. The deterministic evaluation engine scores six rubric dimensions and produces provisional feedback.
3. The teacher reviews the submission and either approves it with a final score or returns it for revision.
4. Teacher approval updates the demo student's skill record, completion count, certificate, notifications, and parent-facing summary.

The evaluation engine is a deterministic demo rubric, not an external AI model. Its results remain provisional until a teacher makes the final decision.

## API routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Runtime and seed-data health summary |
| GET / POST | `/api/phoenix` | Read or write a demo JSON database snapshot; POST also supports reset |
| POST | `/api/evaluate` | Run deterministic provisional evaluation |
| GET | `/api/candidates` | Return candidates filtered by demo eligibility/consent rules |

## Persistence and security scope

- Browser `localStorage` is the primary client-side store for the demonstration.
- Mutations also POST a JSON snapshot to `/api/phoenix`. On Vercel, the current route writes under `/tmp`; that storage is ephemeral and is **not** a durable database or reliable multi-user persistence layer.
- Demo authentication and client-side route guards are for evaluation and walkthroughs, not production identity security.
- Candidate filtering demonstrates age/consent rules, but the current prototype does not provide a production identity, authorization, audit, or data-governance system.
- Do not upload real student records, private counselling notes, identity documents, or sensitive child data.

## Run locally

Requirements: Node.js and npm.

```bash
git clone https://github.com/gauravagarwa1/PROJECT-PHOENIX.git
cd PROJECT-PHOENIX
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Production build:

```bash
npm run build
npm run start
```

Run the automated test suite:

```bash
npm test
```

The tests cover seeded data, deterministic evaluation, student submission and teacher approval, consent/eligibility filtering, JSON import/export, and localStorage recovery.

## Deployment

The repository is configured as a Next.js app and can be imported into Vercel. The demo build does not require a third-party AI API key. Review the persistence and authentication limitations above before using it with anything beyond sample data.

## Browser screenshots

These screenshots were captured from the running Next.js application using Chromium/Playwright after the automated test suite and production build completed. The student portal capture uses the seeded demonstration persona and sample records.

**Landing page**

![Project Phoenix landing page](docs/screenshots/01-phoenix-landing.png)

**Curriculum explorer**

![Project Phoenix curriculum explorer](docs/screenshots/02-curriculum-explorer.png)

**Demo role selector**

![Project Phoenix demo role selector](docs/screenshots/03-demo-role-selector.png)

**Student dashboard**

![Project Phoenix student dashboard](docs/screenshots/04-student-dashboard-demo.png)
