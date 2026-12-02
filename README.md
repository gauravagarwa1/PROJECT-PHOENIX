# Project Phoenix — Student Learning & Analytics Dashboard

![Python](https://img.shields.io/badge/Python-Flask-3776AB?logo=python&logoColor=white)
![Database](https://img.shields.io/badge/Database-SQLite-003B57?logo=sqlite&logoColor=white)
![Frontend](https://img.shields.io/badge/Frontend-JavaScript-F7DF1E?logo=javascript&logoColor=black)

Project Phoenix is a student learning and analytics dashboard project. The project summary below is based on the functionality described in the developer's project documentation.

> **Repository status:** The default branch currently contains no application source files. This README documents the project at a high level; a runnable installation guide and screenshots cannot be supplied until the application code and actual screen captures are committed.

## Project overview

The application is described as a learning workspace for students and teachers, combining project/assignment workflows with dataset exploration and analytics.

## Described capabilities

- Student and teacher project workflows.
- Assignment submission and evaluation.
- Notifications.
- Career guidance.
- Analytics dashboards.
- Multi-file dataset uploads.
- Data exploration and data-quality summaries.
- Generated charts and CSV export.

## Technology stack

| Layer | Technology |
| --- | --- |
| Backend | Python, Flask |
| Database | SQLite |
| Frontend | JavaScript |
| Visualisation | Data visualisation components |

These technologies reflect the project summary. Exact package versions, runtime commands, environment variables, and deployment configuration are not available in the current repository contents.

## Conceptual application flow

The following is a high-level view of the described project, not a verified implementation diagram:

```mermaid
flowchart TD
    U[Student or teacher] --> W[Learning workspace]
    W --> P[Projects and assignments]
    W --> D[Dataset upload and exploration]
    D --> Q[Data-quality summaries]
    D --> C[Charts and CSV export]
    P --> A[Submission and evaluation]
    W --> N[Notifications and career guidance]
    W --> DB[(SQLite)]
```

## Screenshots and demo

No screenshot files or verified public demo URL are currently present in this repository. Add genuine captures of the student dashboard, teacher workflow, dataset exploration, and analytics views under `docs/screenshots/` once the source application is published.

## Run locally

A reliable local setup guide cannot be provided yet because this repository currently has no application code, dependency manifest, or database initialization script. Once those files are committed, add the exact Python version, dependency installation command, environment configuration, database initialization, and startup command here.

## Planned repository contents

When the source is added, include at least:
- Flask application entry point and route modules.
- `requirements.txt` with tested dependency versions.
- Database schema/initialisation code.
- Templates, static assets, and upload-handling code.
- Example configuration without secrets.
- Tests and genuine screenshots.

## Repository

[Browse Project Phoenix](https://github.com/gauravagarwa1/PROJECT-PHOENIX)
