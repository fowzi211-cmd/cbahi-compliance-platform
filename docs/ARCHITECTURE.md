# Architecture — Continuous Compliance Platform (working name: **Mustamir / مستمر**)

> Status: **Approved** by the owner on 2026-10-19.
> "Mustamir" is a neutral placeholder name. The product name must not use the CBAHI mark, and the product must not suggest any endorsement by CBAHI.

## 0. Decisions taken (defaults adopted on the owner's instruction)

| #   | Topic               | Decision                                                                                                                                                                                                                                                         |
| --- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Repo & workflow     | New private repo `cbahi-compliance-platform`. One branch and one PR per milestone. The owner merges.                                                                                                                                                             |
| 2   | Hosting             | The MVP runs locally on Docker. Storage, email and jobs sit behind adapters so production can go to any KSA region (GCP Dammam, Oracle Jeddah/Riyadh, STC Cloud) without code changes.                                                                           |
| 3   | Stack               | Next.js 16 (App Router) + TypeScript, PostgreSQL 16 + Prisma, Better Auth (self-hosted, TOTP MFA), pg-boss jobs, next-intl, Tailwind (logical properties) + shadcn/ui, Playwright-rendered PDFs, Vitest, Playwright e2e, pnpm, docker-compose.                   |
| 4   | Tenancy             | A Tenant can own many Facilities, and users can hold roles in several of them. Shared database with `tenant_id` on every tenant-owned row, enforced in two places: the repository layer **and** Postgres Row-Level Security.                                     |
| 5   | Standards & scoring | Our own import schema (CSV/JSON/XLSX). Scale, weights and roll-up rules are configurable per framework. Only fictional DEMO content is seeded.                                                                                                                   |
| 6   | Trend               | A daily snapshot of the _current, non-expired_ score per element. Internal scores expire after 90 days (configurable) unless re-verified. Mock-survey results are a separate series.                                                                             |
| 7   | Anti-decoration     | Met or Partially Met requires evidence or a tracer observation. Upload timestamps come from the server and cannot be backdated. Consultant scores never overwrite internal scores. The internal-vs-consultant gap is shown on the dashboard.                     |
| 8   | Tiers               | The super-admin assigns tiers manually (no charging in the MVP; gateway settings exist since 2027-01, see §4 "Payment gateway settings"). Consultants are platform staff assigned to Hybrid tenants. On-demand requests are tickets routed to the platform team. |
| 9   | Struggle signal     | Any ESR element Not Met, **or** more than 5 overdue CAPA items, **or** a survey within 90 days with readiness below 80%. All thresholds are configurable.                                                                                                        |
| 10  | Demo & privacy      | The demo has fictional ambulatory-care placeholder standards only and a neutral brand. Uploads require a "no patient data" attestation plus a pattern scan of extractable text. Hijri display uses Umm al-Qura via `Intl` (`islamic-umalqura`).                  |

## 1. Stack and why

| Concern   | Choice                                                                                                       | Reason                                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web app   | **Next.js 16 App Router, TypeScript strict**                                                                 | One codebase for UI and server actions/route handlers. Server components keep data access on the server.                                                                 |
| DB        | **PostgreSQL 16**                                                                                            | RLS for defence-in-depth tenant isolation, JSONB for framework configuration, mature managed offerings in KSA regions.                                                   |
| ORM       | **Prisma**                                                                                                   | Typed models and migrations. RLS is applied through a Prisma client extension that sets `app.tenant_id` per transaction (see §5).                                        |
| Auth      | **Better Auth** (email+password, TOTP 2FA, sessions in our DB)                                               | Self-hosted, so no identity data leaves the region. Auth0 and Clerk were rejected for data-residency reasons. Authorization is **our own** RBAC (§6), not the library's. |
| Jobs      | **pg-boss**                                                                                                  | A Postgres-backed queue, so there is no Redis to operate. It handles reminders, escalations, daily snapshots and email sending.                                          |
| Files     | **S3-compatible** (SeaweedFS locally)                                                                        | Works with any regional object store. Short-lived signed URLs, server-side encryption.                                                                                   |
| Email     | SMTP adapter (Mailpit locally)                                                                               | Swappable for a regional provider.                                                                                                                                       |
| i18n      | **next-intl**, `ar` (default) and `en`                                                                       | Locale-prefixed routes (`/ar/...`, `/en/...`), ICU messages, `dir` set on `<html>`.                                                                                      |
| UI        | Tailwind with **logical properties only** (`ms-`, `pe-`, `start-`), shadcn/ui, IBM Plex Sans Arabic + Inter  | Mirrors correctly in RTL without per-component overrides.                                                                                                                |
| PDF       | HTML report → **Playwright `page.pdf()`**                                                                    | Correct Arabic shaping, bidi handling and fonts, which most JS PDF libraries get wrong.                                                                                  |
| Tests     | **Vitest** (unit and integration against a real Postgres), **Playwright** (e2e, mobile viewport for tracers) | Business rules are pure functions and easy to test. Isolation tests hit a real DB with RLS.                                                                              |
| Local dev | docker-compose: postgres, seaweedfs (S3), mailpit                                                            | `pnpm dev` + `docker compose up -d`.                                                                                                                                     |

**Deployment shape (later):** two processes from one image: `web` (Next.js) and `worker` (pg-boss consumers). Managed Postgres plus object storage in a KSA region. Secrets come from environment variables or the cloud secret manager.

## 2. Module boundaries

Modular monolith. Each module owns its tables, exposes a typed **service API**, and is the only code allowed to query its tables. UI and other modules call services, never Prisma directly.

```
src/
  app/[locale]/...            # routes (thin): parse input → call service → render
  modules/
    identity/       users, sessions, MFA, lockout (Better Auth behind it)
    tenancy/        tenants, facilities, departments, memberships, invitations, RBAC policy, onboarding progress
    standards/      frameworks, chapters, standards, elements, scales, import, facility frameworks and
                    element applicability, crosswalk (phase 2)
    assessments/    assessments, element scores, scoring & roll-up engine, readiness
    tracers/        tracer templates, schedules, runs, random sampling
    findings/       findings, CAPA items, escalation
    documents/      documents, versions, approvals, review/expiry reminders, PHI guard
    committees/     committees, meetings, minutes ↔ elements
    records/        record sources: a department's own log, uploaded each period as an
                    Excel/CSV export and read into one figure that counts as evidence
    surveys/        survey cycle (M5), mock surveys, PDF report
    dashboards/     snapshots, trend queries, readiness overview
    notifications/  notification service + channels (in-app, email; SMS/WhatsApp later)
    subscriptions/  tiers, feature gates, consultant assignment, service requests, struggle signal
    payments/       payment gateway settings (Moyasar, HyperPay); charging later (phase 2)
    audit/          append-only audit log
    governance/     organization-wide oversight (M16): audit log viewer, tenant data export
  lib/              db (Prisma + tenant context), auth, i18n, storage, jobs, dates, pdf
  worker/           job registration (imports module job handlers)
```

Each module is laid out as: `domain/` (pure functions and types, no I/O), `service.ts` (use cases, permission checks, audit), `repo.ts` (Prisma, tenant-scoped), `jobs.ts`, `ui/` (module components).

Dependency rule: `domain` imports nothing outside itself. `service` may call other modules' **services**. Cycles are forbidden, and an ESLint boundaries rule enforces this.

## 3. Data model

Conventions: UUID v7 ids. Every tenant-owned table has `tenant_id`. `created_at`, `updated_at`, `created_by` everywhere. Bilingual text is stored as paired `*_ar` / `*_en` columns (simple, indexable, and only two locales are planned). Soft delete (`archived_at`) for business records. The audit log is never deleted.

### 3.1 Standards library (global, not tenant-owned)

```mermaid
erDiagram
  Framework ||--o{ Chapter : has
  Framework ||--|| ScoringScale : uses
  ScoringScale ||--o{ ScoreLevel : defines
  Chapter ||--o{ Standard : has
  Standard ||--o{ Element : has
  Element }o--o{ FacilityType : "applies to"
  Element }o--o{ DepartmentType : "applies to"
  Element ||--o{ ElementEvidenceType : expects
  Element ||--o| GuidanceNote : "our guidance"
  Framework ||--o{ FrameworkImport : "imported via"
  Element }o--o{ Element : "Crosswalk (phase 2)"

  Framework {
    uuid id
    string code "DEMO-AMB"
    string name_ar
    string name_en
    string edition
    string program "CBAHI programme code (section 9)"
    enum status "draft|active|retired"
    jsonb rollup_config
    string license_note
  }
  ScoringScale { uuid id  string name }
  ScoreLevel {
    uuid id
    string code "MET|PM|NM|NA"
    string label_ar
    string label_en
    decimal value "0..1"
    bool counts_in_denominator
    bool requires_evidence
    bool generates_finding
    int sort
  }
  Chapter { uuid id  string code  string title_ar  string title_en  int sort }
  Standard { uuid id  string code  string title_ar  string title_en  decimal weight }
  Element {
    uuid id
    string code "DEMO-LD.1.2"
    text title_ar
    text title_en
    text description_ar
    text description_en
    bool is_esr
    decimal weight
  }
  ElementEvidenceType { uuid element_id  enum type "document|observation|interview|record_review|kpi" }
  GuidanceNote { uuid element_id  text body_ar  text body_en  int version }
```

**As built in M4** (differences from the diagram above):

- The scoring scale belongs to the edition: `score_level.framework_id` replaces a separate `ScoringScale` table, so a later edition can change the levels without rewriting how older assessments were scored.
- Applicability and evidence types are code arrays on `element` (`evidence_types`, `facility_types`, `department_types`, GIN-indexed) validated against the `facility_type` and `department_type` catalogue tables. An empty facility list means every facility type; an empty department list means facility-wide.
- Titles are nullable per language, with a CHECK that at least one exists; the UI shows the other language with a "translation missing" badge.
- `GuidanceNote` (our own guidance per element) is deferred until a milestone needs it.
- Library tables are global. The app role has SELECT only, and RLS hides `draft` editions and their rows from it (their licence is not yet confirmed). `framework_import` is invisible to the app role.

`rollup_config` (validated with Zod) sets how scores combine at each level, for example:

```json
{
  "standard": { "method": "weighted_average", "met_threshold": 1.0, "pm_threshold": 0.5 },
  "chapter": { "method": "weighted_average" },
  "facility": { "method": "weighted_average" },
  "esr": { "allowed_levels": ["MET", "NM"], "any_not_met_blocks_readiness": true },
  "readiness": { "ready_score": 0.8, "min_standard_score": null }
}
```

Supported methods: `weighted_average`, `all_must_meet`, and `threshold` (the share of child elements at or above a level). New methods are added as pure functions in `assessments/domain/rollup.ts`.

### 3.2 Tenancy, people, access

```mermaid
erDiagram
  Tenant ||--o{ Facility : owns
  Tenant ||--|| Subscription : has
  Facility ||--o{ Department : has
  Facility }o--|| FacilityType : is
  Facility ||--o{ FacilityFramework : "applies"
  FacilityFramework }o--|| Framework : references
  Department }o--o| DepartmentType : is
  User ||--o{ Membership : holds
  Membership }o--|| Facility : "scoped to"
  Membership }o--o| Department : "optionally scoped to"
  User ||--o{ ConsultantAssignment : "is assigned"
  ConsultantAssignment }o--|| Facility : covers
  Facility ||--o{ ElementApplicability : overrides
  Facility ||--o{ SurveyCycle : has

  Tenant { uuid id  string name  string default_locale }
  Subscription { uuid tenant_id  enum tier "platform|hybrid"  date starts_on  date ends_on  jsonb feature_overrides }
  Facility { uuid id  uuid tenant_id  string name_ar  string name_en  string license_no  string city }
  Department { uuid id  uuid facility_id  string name_ar  string name_en }
  User { uuid id  string email  string name  string locale  bool mfa_enabled  bool is_platform_admin  bool is_platform_consultant }
  Membership { uuid user_id  uuid facility_id  uuid department_id  enum role }
  ElementApplicability { uuid facility_id  uuid element_id  bool applicable  text justification }
  SurveyCycle { uuid facility_id  date last_survey_on  date next_expected_on  enum accreditation_status  text notes }
```

`ElementApplicability` records facility-level N/A decisions **with a justification**. A surveyor will ask why an element is N/A, so a justification is mandatory.

**As built in M5** (differences from the diagram above):

- `Facility.type` has a foreign key to the `facility_type` catalogue, and `Department.department_type` an optional one to `department_type`. The tenancy module keeps the facility-type codes as a constant list for validation; it matches the catalogue rows seeded by the M4 migration.
- `FacilityFramework`, `ElementApplicability` and `SurveyCycle` are tenant-owned (RLS policy, composite FK to the facility). The first two belong to the standards module, `SurveyCycle` to surveys. Their foreign keys to `framework` and `element` are `ON DELETE RESTRICT`, so a library edition in use cannot be deleted.
- `ElementApplicability` stores exceptions only, in both directions: "not applicable" (a DB CHECK requires a justification of at least 10 characters) and "applicable although the framework ties it to another facility type". A decision equal to the framework's rule deletes the override (rule 11).
- `SurveyCycle` is one current row per facility (status, last survey date, expected next date, notes). Dates are `DATE` columns, passed as `YYYY-MM-DD` strings so no time zone can shift them.
- Onboarding progress is two columns on `facility`: `onboarding_steps` (steps saved so far) and `onboarded_at` (set once, when the last open step is saved). The wizard is owner-only (`facility.updateSettings`) and always works on the active facility from the session. Settings links back to its steps.
- Moving a facility to a newer framework edition (and carrying its decisions across) is deferred to the milestone that first needs it; a retired edition already chosen stays selected until then.

**As built in M14** (differences from the diagram above):

- `ConsultantAssignment` is tenant-owned (RLS, composite FK to the facility) with `assigned_by`, `created_at`, `ended_at` and `ended_by`. Ending keeps the row as history; a partial unique index allows one live assignment per consultant and facility. The app role cannot write it at all: only the platform admin assigns, through `withSystem`, and each change is audited in the tenant's chain.
- `ServiceRequest` (`service_request`) is tenant-owned: `kind` (mock survey, consultation, gap assessment; empty on an offer until accepted), `status`, `origin` (`user` or `struggle_signal`), `signal_reasons`, the facility's `note`, the platform team's `platform_note`, and `submitted_at` / `closed_at`. DB CHECKs keep the lifecycle honest (an offer comes only from the signal, `closed_at` is set exactly for closed statuses, notes are at most 2000 characters). The app role cannot delete requests.
- A consultant's facilities are found before the tenant is known by the `SECURITY DEFINER` lookup `app_consultant_facilities(user)`. It returns a facility only while the assignment is live, the user still holds `is_platform_consultant`, the facility is not archived and the tenant is on Hybrid within its term (Riyadh date). Access therefore stops by itself when the term lapses.
- `app_user` gains a second read policy: a tenant also sees the consultants assigned to it, so the owner can see who has access.

### 3.3 Assessment, findings, CAPA

```mermaid
erDiagram
  Facility ||--o{ Assessment : runs
  Assessment ||--o{ ElementScore : contains
  ElementScore }o--|| Element : scores
  ElementScore }o--|| ScoreLevel : "level"
  ElementScore ||--o{ ScoreEvidence : "backed by"
  ScoreEvidence }o--o| DocumentVersion : cites
  ElementScore ||--o| Finding : raises
  Finding ||--o{ CapaItem : "action plan"
  CapaItem ||--o{ CapaEvidence : "closed with"
  TracerTemplate ||--o{ TracerRun : instantiates
  TracerRun ||--|| Assessment : "is an"
  Facility ||--o{ ElementStatus : "current status"
  Facility ||--o{ ComplianceSnapshot : "daily"

  Assessment {
    uuid id
    uuid tenant_id
    uuid facility_id
    enum kind "self|tracer|mock_survey"
    enum source "internal|consultant"
    uuid department_id
    enum status "draft|in_progress|submitted|locked"
    timestamptz started_at
    timestamptz submitted_at
  }
  ElementScore { uuid id  uuid assessment_id  uuid element_id  uuid score_level_id  text comment  uuid scored_by  timestamptz scored_at }
  ScoreEvidence { uuid element_score_id  enum kind "document|observation|interview|record_review|kpi"  uuid document_version_id  text note }
  Finding { uuid id  uuid element_score_id  enum severity "esr|high|medium|low"  enum status "open|in_progress|closed|verified"  text statement_ar  text statement_en }
  CapaItem { uuid id  uuid finding_id  uuid owner_user_id  date due_on  enum status "open|in_progress|done|overdue|cancelled"  int escalation_level  timestamptz closed_at }
  ElementStatus { uuid facility_id  uuid element_id  enum source  uuid last_score_id  timestamptz verified_at  timestamptz expires_at }
  ComplianceSnapshot { uuid facility_id  date day  enum series "internal|consultant"  uuid chapter_id  uuid department_id  decimal score  int esr_not_met  int elements_expired }
  TracerTemplate { uuid id  uuid facility_id  uuid department_id  int sample_size  enum frequency "weekly|monthly"  jsonb element_pool }
```

- **`ElementStatus`** is the materialized _current_ state per element and source (internal or consultant). It is updated when an assessment is submitted. A row whose `expires_at` has passed counts as **"Not verified"**: it scores 0 in readiness and is shown greyed out.
- **`ComplianceSnapshot`** is written nightly by a job. The trend chart reads only snapshots, which makes it cheap and historically honest: a later edit cannot rewrite past days.
- A **tracer run** is an `Assessment(kind=tracer)` over a random sample of the template's element pool. Sampling is weighted toward elements whose status is oldest or failing. The seed is stored for audit.
- **Mock survey** is `Assessment(kind=mock_survey, source=consultant|internal)`. Once locked, it becomes the source of the PDF report.

**As built in M7** (differences from the diagram above):

- `assessment.status` is `in_progress | submitted`. Submitting is the lock; `draft` and a separate `locked` state are not needed for self-assessment and can be added when mock surveys need them. A CHECK ties `submitted_at` to `submitted`.
- A **trigger** refuses any UPDATE or DELETE of a submitted assessment and any INSERT, UPDATE or DELETE of its scores or evidence, whatever the application does. Corrections are a new assessment.
- `element_score` stores `score_level_id` (the edition's level) with `unique(assessment_id, element_id)`. `scored_at` is server time, reset on every save.
- `score_evidence` has `kind`, `note` and `url`. Until M8 a `document` is cited by link (http or https only, opened with `rel="noopener noreferrer nofollow"`); M8 adds `document_version_id`. A CHECK requires a link for a document and a note for every other kind.
- `element_status` stores `level_code` and `element_score_id` and is unique per `(facility_id, element_id, source)`.
- `finding` lives in the `findings` module (`raiseFindings(tx, ctx, …)` runs inside the submit transaction). It stores `statement` (the scorer's comment, in the language it was written in) instead of `statement_ar`/`statement_en`, plus `element_id`, `department_id` and `level_code` so later screens need no joins through the score.
- All five tables have `tenant_id`, composite foreign keys and the `tenant_isolation` RLS policy.

**As built in M9** (differences from the diagram above):

- `capa_item.status` is `open | in_progress | done | cancelled`. **Overdue is not stored**: it follows from `due_on` and the day, so it can never be stale. `escalation_level` is computed the same way. M10 records which levels have been notified as notification dedupe keys (`capa:{id}:{due_on}:level{n}`), not as a column, so moving the due date starts the schedule afresh. `capa_item` also stores `action` (the text of the plan), `closure_note`, `closed_by`, and `department_id` copied from the finding for scoping.
- `capa_evidence` holds closure proof: `kind` `document` (an approved `document_version_id`, composite FK) or `link` (`url`), with an optional `description`.
- `finding` gains `closed_at`, `verified_at` and `verified_score_id` (the later score that proved the fix). A CHECK keeps them consistent with `status`.
- **Triggers:** an item cannot become `done` without at least one `capa_evidence` row, and the evidence of a done or cancelled item cannot be added, changed or removed until it is reopened.
- Both new tables have `tenant_id`, composite foreign keys and the `tenant_isolation` RLS policy.

**As built in M11** (differences from the diagram above):

- A tracer run is an `assessment` with `kind = tracer` and `assigned_to` (who walks it; a CHECK allows it on tracers only). Its scope is the fixed sample in `assessment_element (assessment_id, element_id)`, written when the run starts and refused afterwards by a trigger, so a run's elements cannot be swapped for easier ones.
- `tracer_template` stores `framework_id`, `department_id` (null for the whole facility), `name_ar`/`name_en` (at least one), `sample_size` (1 to 30), `frequency` (`weekly | monthly`), an optional `assignee_user_id` and `archived_at`. The pool is `tracer_template_chapter` (no rows means every chapter) instead of a jsonb list of elements, so a pool follows the facility's applicability decisions and the department's type.
- `tracer_run (assessment_id, template_id, seed, candidates, sample_size)` records the draw: the 32-hex-digit seed and every candidate with its weight at that moment. A trigger refuses any change. The run screen re-draws from these and says whether it gives back the same sample.
- All four new tables have `tenant_id`, composite foreign keys and the `tenant_isolation` RLS policy.

**As built in M13** (differences from the diagram above):

- `compliance_snapshot` holds **one row per facility, edition, day and series** (primary key `(facility_id, framework_id, day, series)`), not one row per chapter or department. The chapter and department breakdowns are `chapters` and `departments` jsonb arrays of `{id, score, counted, scored, esrNotMet, esrUnverified}` on that row. One row per day keeps the trend query to a single index range, and a breakdown always belongs to the same evaluation as its total.
- The row also stores `status` (`not_ready | at_risk | ready`), `score` (0..1, null when nothing counts), `counted`, `scored`, `esr_not_met`, `esr_unverified`, `elements_expired` and `overdue_capa`, with CHECKs on the ranges.
- **Frozen:** a trigger refuses any UPDATE, so a recorded day is never rewritten. The job inserts with `ON CONFLICT DO NOTHING`, so running it twice on a day adds nothing.
- `day` is the Riyadh calendar day. The consultant series is written only once a consultant has scored something in that edition.
- `tenant_id`, composite foreign keys and the `tenant_isolation` RLS policy, as for every tenant-owned table.

**As built in M15** (differences from the diagram above):

- A mock survey is an `assessment` with `kind = mock_survey`, whole-facility (no department), `source` set from who starts it (`internal` for the quality team, `consultant` for an assigned consultant). Submitting is the lock, as for every assessment; no separate `locked` status was needed.
- `survey_report (assessment_id, locale, document_id, created_by, created_at)` links a locked mock survey to its printed report, one row per language (`unique(assessment_id, locale)`, CHECK `locale in ('ar','en')`). The PDF itself is a `document` of the new type `report`. A trigger refuses a row unless the assessment is a submitted mock survey and the document is a report of the same facility; another refuses any UPDATE or DELETE, so an issued report stays tied to its survey.
- `tenant_id`, composite foreign keys and the `tenant_isolation` RLS policy.

### 3.4 Documents, committees, notifications, audit

```mermaid
erDiagram
  Document ||--o{ DocumentVersion : versions
  Document }o--o{ Element : "linked to"
  DocumentVersion ||--o{ DocumentApproval : "approval steps"
  Committee ||--o{ Meeting : holds
  Meeting ||--o{ MeetingMinute : records
  Committee }o--o{ Element : oversees
  MeetingMinute }o--o{ Element : "evidence for"
  User ||--o{ Notification : receives
  ServiceRequest }o--|| Facility : for
  AuditEvent }o--|| Tenant : "scoped to"

  Document { uuid id  uuid tenant_id  uuid facility_id  enum type "policy|procedure|form|plan|other"  string title_ar  string title_en  uuid owner_user_id  enum status "draft|in_review|approved|retired" }
  DocumentVersion { uuid id  int version  string storage_key  string sha256  string mime  bigint bytes  date effective_on  date review_on  date expires_on  bool phi_attested  jsonb phi_scan  timestamptz uploaded_at }
  DocumentApproval { uuid version_id  uuid approver_user_id  enum decision "approved|rejected"  text comment  timestamptz decided_at }
  Committee { uuid id  uuid facility_id  string name_ar  string name_en  enum frequency }
  Meeting { uuid id  uuid committee_id  date held_on  uuid minutes_document_version_id }
  Notification { uuid id  uuid user_id  string type  jsonb payload  enum channel "in_app|email|sms|whatsapp"  timestamptz read_at  timestamptz sent_at }
  ServiceRequest { uuid id  uuid facility_id  enum kind "mock_survey|consultation|gap_assessment"  enum status  enum origin "user|struggle_signal" }
  AuditEvent { bigint id  uuid tenant_id  uuid actor_user_id  string action  string entity  uuid entity_id  jsonb before  jsonb after  inet ip  timestamptz at  bytea prev_hash  bytea hash }
```

**As built in M8** (differences from the diagram above):

- `document_version.status` is `in_review | approved | rejected | superseded`; a document has no status of its own. Its state is its newest approved version (current, due for review or expired), or "retired" once `document.retired_at` is set. One version waits for review at a time, and approving one supersedes the previous approved version in the same transaction.
- `document_version` stores `file_name`, `content_type`, `bytes`, `sha256` (32 bytes), `storage_key`, the three dates, `change_note`, `phi_attested` (CHECK true), `phi_scan` (`{ scanned, hits: [{ kind, count }] }`, never the matched text) and `phi_override`. A trigger refuses any change to the file and PHI columns, any date change once decided, and any delete. `document_approval` is append-only (trigger).
- `Document }o--o{ Element` is the `document_element` table. `score_evidence.document_version_id` cites a version; links cited before M8 stay valid, and a link is still accepted for a document kept outside the platform.
- **Uploads go through the server**, not straight to the bucket with a signed PUT URL as ROADMAP M8 first said: the file must be type-checked from its bytes, hashed and scanned for PHI before it is stored, so a file that fails never reaches storage. A server action takes up to 10 MB. **Downloads** use signed GET URLs (5 minutes), minted by a route only after the permission check, at the moment of the click. Objects are written with server-side encryption under `tenants/{tenantId}/facilities/{facilityId}/documents/{documentId}/{versionId}`.

**As built in M10** (differences from the diagram above):

- `notification` has no `channel` column. It is one in-app notice per person and event, and it is **also the email outbox**: `email_status` (`pending | sent | skipped | failed`), `emailed_at`, `email_attempts`. A CHECK keeps `emailed_at` set exactly when the status is `sent`. Business code writes the notice in the same transaction as the change that caused it, so a crash after commit never loses an email: the worker's next sweep sends it.
- `priority` is `immediate | digest`, fixed by the type. `payload` is validated with a zod schema per type and holds only what the template needs (codes, titles, dates), never personal data beyond the recipient.
- `dedupe_key` is unique per `(tenant_id, user_id)`, so daily jobs can run twice, or catch up, without sending a notice twice.
- `notification_preference (tenant_id, user_id)` stores `email_immediate`, `email_digest` and an optional email `locale` (else the user's UI locale). Both tables are tenant-owned with RLS.

**As built in M12** (differences from the diagram above):

- There is no `MeetingMinute` table. Minutes are a `document` of the new type `minutes`, and `meeting.minutes_document_id` points at the document, not at one version: a correction is a new version of the same document, approved like any other, so the meeting keeps one set of minutes with its history.
- `MeetingMinute }o--o{ Element` is `document_element`: when minutes are filed they are linked, in the same transaction, to every element the committee oversees at that moment (`committee_element`). Links made later to the committee do not reach back to older minutes, which record what the committee oversaw when it met.
- `committee` has `chair_user_id` (optional), `created_by`, `archived_at` (dissolved committees leave the list; their meetings and minutes stay). `meeting` is unique per committee and day. A trigger keeps filed minutes on their meeting: once `minutes_document_id` is set it cannot change, the meeting cannot move or be deleted, and the document must be minutes of the committee's own facility.

**As built in M15** (differences from the diagram above):

- `document.type` gains `report`: a printed mock survey report, filed by the platform rather than uploaded. Its single version is approved on creation (audited as `approve` with `generated: true`), facility-wide, effective on the print day, with no review or expiry date. A report can be read and downloaded by every member but never cited as evidence or linked from the upload form.

**Record sources** (after M17, `records` module; see §4 for the rules):

- `record_source`: a log a department already keeps outside the platform (a maintenance register, an observation sheet, a pharmacy check list). `facility_id`, optional `department_id`, `name_ar`/`name_en` (at least one, CHECK), `frequency` (`monthly | quarterly`), `method` (`share | count | average`), optional `target` with `target_direction` (`at_least | at_most`; both or neither, CHECK), the saved column mapping (`value_column`, `date_column`, `match_values text[]`), `created_by`, `archived_at`.
- `record_source_element (source_id, element_id)`: the elements the figure is evidence for.
- `record_upload`: one period's file and its figure. `period_start`/`period_end`, the method and target **as they were at upload**, `value`, `numerator`, `denominator`, `rows_total`, `skipped` (counts and the first line numbers only), the file (`file_name`, `content_type`, `bytes`, `sha256`, `storage_key`), `phi_attested` (CHECK true), `phi_scan`, `phi_override`, `uploaded_by`, `uploaded_at`. A trigger refuses UPDATE and DELETE: a correction is a newer upload for the same period, and the older one stays on record as replaced.
- `score_evidence.record_upload_id` cites one upload (kind `kpi` only, CHECK). All three tables are tenant-owned with RLS; files live under `tenants/{tenantId}/facilities/{facilityId}/records/{sourceId}/{uploadId}` and are part of the data export (`records/`).
- This takes the place of the planned `KpiDefinition` / `KpiValue`: a figure is not typed in, it is read from the facility's own export, and the export is kept behind it.
- _Batch 2 (paper logs)._ `record_source.input` is `file | paper`, and `record_source.value_options` (at most 30) holds every entry the result column may take, for the template's drop-down. `record_upload.entry` is `file | photo | manual`. A `manual` figure has no file columns, and `file` and `photo` carry all of them (CHECK `record_upload_file`). A photo is PNG or JPEG, and an export is a spreadsheet (CHECK `record_upload_content_type`). For a paper figure `rows_total` is the denominator.

**Phase 2 placeholders**: tables designed, not built. `StaffCredential` (SCFHS licence, BLS/ACLS) with expiry reminders reuses the document reminder job. `Incident`. `Crosswalk(element_a, element_b, relation)`. `SeasonalCycle` (a facility with `active_from`/`active_to` and time-bounded snapshots). The benchmarking view aggregates `ElementStatus` across tenants with k-anonymity (no result for groups smaller than 5 facilities).

## 4. Core business rules (pure functions, fully unit-tested)

1. **Element score.** A level with `requires_evidence = true` (MET and PM by default) cannot be saved without at least one `ScoreEvidence`. NA at the element level needs a comment. NA does not count in the denominator.
2. **Roll-up.** Element → standard → chapter → facility uses `rollup_config`, with weights from `Standard.weight` and `Element.weight`.
3. **ESR.** ESR elements accept only MET or NM. **Any ESR element that is NM, or not verified (expired or never scored), makes the facility "Not ready", whatever the overall %.**
4. **Readiness status.** `not_ready` (ESR rule) → `at_risk` (score below the edition's pass mark, default 80%; any standard below the edition's per-standard minimum, if it sets one; or more than 5 overdue CAPA items) → `ready`.
5. **Expiry.** An internal score expires `score_validity_days` (default 90) after `verified_at`. A consultant score does not expire, but it is shown with its date.
6. **Finding generation.** A level with `generates_finding` (NM and PM) creates a Finding automatically, with severity `esr` when the element is ESR.
7. **CAPA lifecycle.** A CAPA item cannot be set to `done` without closure evidence. When it is overdue, a job escalates it: level 1 notifies the owner, level 2 the quality manager (after 7 days), level 3 the facility owner (after 14 days). A finding closes when all its CAPA items are done. It is _verified_ only by a later score of MET on the element.
8. **Document lifecycle.** Only `approved` versions count as evidence. Reminders go out at 30, 14 and 1 days before `review_on` or `expires_on`. An expired document stops counting as evidence and flags the linked elements.
9. **Struggle signal.** See decision 9. It is evaluated nightly per Platform-tier facility and raises an in-app offer (a `ServiceRequest` draft) at most once per 14 days.
10. **Feature gates.** `can(tenant, feature)` is read from a tier matrix plus `feature_overrides`. Hybrid only: consultant assignment, consultant mock surveys, gap-assessment workflow. Everyone: all software modules.
11. **Applicability.** An element applies to a facility when its framework edition is chosen for the facility and the element's `facility_types` is empty or contains the facility's type, unless the facility recorded an override, which always wins. Ruling an element out needs a justification of at least 10 characters (a surveyor must be able to check it). ESR elements may be ruled out, but the screen counts and flags them. A decision that matches the framework's own rule clears the override. Frameworks are suggested from the facility type (`suggestedPrograms`), and the owner confirms them. (`standards/domain/applicability.ts`)
12. **Survey cycle.** A facility that was never surveyed has no last-survey date; any other status needs one, not in the future. The next expected survey must come after the last one and is suggested three years later (29 February rolls to 28 February). (`surveys/domain/survey-cycle.ts`)

**As built in M6** (`src/modules/assessments/domain/`, pure functions, no tables yet; the tables arrive with M7):

- _Scale._ Roll-up works on each level as a fraction of the scale's top counting level, so an edition may use any values (1/0.5/0, 2/1/0, 100/50/0). A level with `counts_in_denominator = false` (NA) drops the element out.
- _Element score (rule 1)._ Problems are reported together: `unknownLevel`, `elementNotApplicable` (an element the facility ruled out in M5 cannot be scored; that decision is made once, with a justification), `esrLevelNotAllowed` (ESR levels come from `rollup_config.esr.allowed_levels`), `evidenceRequired`, and `commentRequired` for an element-level NA.
- _Roll-up (rule 2)._ An applicable element with no current score (never scored, or expired) counts as **0**, not as missing: compliance nobody has verified recently cannot be claimed, and a surveyor scores every applicable element. Coverage is reported beside the score (`counted`, `scored`). `weighted_average` is Σw·s/Σw; `all_must_meet` is 1 only when every child is fully met, else 0; `threshold` maps the weighted share of fully met children to 1 at or above `met_threshold`, 0.5 at or above `pm_threshold`, else 0 (the standard's thresholds are used at every level). Children with no score or weight 0 take no part. At facility level a chapter weighs the sum of its standards' weights, so a small chapter does not outvote a large one.
- _ESR (rule 3)._ "Not met" means an ESR element scored below full compliance; "not verified" means never scored or expired. Either makes the facility `not_ready`. If an edition sets `any_not_met_blocks_readiness = false`, they make it `at_risk` instead.
- _Readiness (rule 4)._ `ready` needs a score of at least `readyScore` (default 0.8, inclusive) and at most `maxOverdueCapa` (default 5) overdue CAPA items. With nothing to score it is `at_risk`. The reasons are returned with the status.
- _Pass mark and per-standard minimum (2026-10-24)._ `readyScore` and `minStandardScore` come from the edition's `rollup_config.readiness` (`ready_score`, default 0.8; `min_standard_score`, default none), because accreditation programmes set their own decision rules: one may pass a facility at 75% overall only if no single standard scores below 50%. A standard below the minimum (inclusive at the minimum; a standard with nothing that counts is left out, an unverified one scores 0) adds the `standardBelowMinimum` reason and makes the facility `at_risk`. The dashboard draws each edition's own pass mark on its trend, and the mock-survey report applies both to what the surveyor scored. "Core" standards whose sub-standards cannot be partially met are modelled by marking those elements ESR. `maxOverdueCapa` stays a platform default, and the struggle signal (rule 9) keeps its own 0.8. Old editions have no `readiness` block and get the defaults, so nothing changes for them.
- _Expiry (rule 5)._ Runs from when the score was recorded (server time), not from when the assessment was submitted: an observation is as old as the day it was made. Expired from the expiry instant on. The validity is a positive whole number of days.
- _ElementStatus._ One row per element **per source**, so a consultant score never replaces an internal one (decision 7). A submitted score replaces the status unless the status comes from a newer score, so submitting an old draft late cannot roll an element back. `evaluateFacility` chains current levels → roll-up → readiness for one series at a given `now`.

**As built in M7** (`assessments/domain/assessment.ts`, `findings/domain/severity.ts`, `assessments/service.ts`):

- _Scope._ A whole-facility assessment covers every applicable element. A department assessment covers the applicable elements whose `department_types` include the department's type; facility-wide elements (no department types) stay with the whole-facility assessment, so a department head never answers for governance they do not run. A department with no type, or no element of its type, cannot be assessed (`nothingToScore`).
- _Saving a score._ The score is saved with any new evidence, then rule 1 is checked against what is stored, so evidence added earlier counts; a broken rule rolls the save back. Evidence of a level that requires it cannot be removed down to none.
- _Submit._ Every element in scope must be scored (`incomplete`), because a surveyor scores every applicable element. Submitting writes `ElementStatus` (rule above), raises the findings and locks the assessment in one transaction.
- _Finding severity (rule 6)._ `esr` for an ESR element; otherwise `high` when the level has no compliance (normalized 0) and `medium` for partial compliance. `low` is left for findings raised by hand.
- _Readiness._ The dashboard evaluates the internal series per edition the facility uses, as of now. Score validity is the default 90 days until per-tenant settings arrive.
- _Who._ Scoring follows `assessment.score` (owner and quality manager facility-wide, department head for their own department). Anyone with `dashboard.view` for the scope can read an assessment and its findings; facility-level readiness needs facility-wide `dashboard.view`.

**As built in M11** (`tracers/domain/`, `tracers/service.ts`):

- _Sampling._ Each candidate gets a weight: 4 when never verified or expired, 3 when its current score is short of full compliance, and from 1 to 2 when met, rising with the age of the check up to the score's validity. A known gap therefore always outweighs a stale compliant check. The draw is weighted sampling without replacement (Efraimidis–Spirakis, keys `ln(u)/w`) on a seeded 128-bit generator, ordered by element id, so the same seed and candidates always give the same sample. A pool smaller than the sample is taken whole.
- _Schedule._ A template is due on the day it is made, then one period (7 days, or one calendar month kept to the month's last day) after its last run started. It is overdue once a further whole period passes without a run. One run per template is open at a time.
- _Results._ A run is scored like any assessment (rule 1: Met and Partially Met need evidence, here an observation, interview or record review), and submitting it updates `ElementStatus`, raises findings and verifies closed ones exactly as a self-assessment does. Every sampled element must be checked before submitting.
- _Paper form (after M17)._ `/tracers/runs/{id}/print` prints a run that has started: its own sample (so the paper and the screen always ask about the same elements), a checkbox per level (ESR elements only their allowed levels), the three ways of checking, note lines and a signature block. A QR code opens the run, so whoever walked it on paper records the results in the platform afterwards. The results are still recorded and submitted by a person in the platform, and nothing is read from the paper automatically.
- _Who._ `tracer.manage` (owner and quality manager facility-wide, department head for their department) creates and archives templates. `tracer.run` adds the assignee: a staff member assigned to a template can start and walk its runs. A run started by a manager is assigned to the template's assignee if there is one. Self-assessment lists leave tracer runs out; they have their own screen.

**As built in M12** (`committees/domain/`, `committees/service.ts`):

- _Schedule._ Frequencies are monthly, quarterly, every six months and yearly. The next meeting is due one period after the last meeting held (calendar months, kept to the last day of a shorter month), or one period after the committee was formed if it has not met. It shows as due soon from 14 days before and overdue from the day after. Only meetings that took place are recorded: a date after today (Riyadh) is refused.
- _Minutes as evidence._ Filing minutes creates a facility-wide `minutes` document through document control (attestation, PHI scan, approval), in force from the meeting day and linked to the overseen elements. Once approved, the minutes are a citable version for those elements under rule 8, offered first in the score form like any linked document. One set of minutes per meeting; a meeting with minutes cannot be deleted.
- _Who._ `committee.manage` (owner and quality manager, facility-wide) creates, edits and dissolves committees, chooses the elements they oversee, records meetings and files minutes. Approving minutes follows `document.approve`. Every member of the facility can read committees and meetings. Meeting reminders are not built.

**As built in M13** (`assessments/domain/compliance.ts`, `dashboards/domain/`, `dashboards/service.ts`, `dashboards/jobs.ts`):

- _Breakdown._ `complianceBreakdown` evaluates one series of a facility as of `now` (rules 2 to 5) and adds per-chapter and per-department scores. A department is scored on exactly the elements a department self-assessment would cover (its type's elements), so the two never disagree; a department with no such elements has no score.
- _Snapshot._ The `snapshots` job runs at 23:50 Riyadh time and records the day's internal series per facility and edition, plus the consultant series once there is one. Scores are rounded to 5 decimals.
- _Overview._ Per edition: readiness with its reasons and a "Not ready" banner, the ESR elements not met or not verified, scores by chapter and department, and the elements without a current score (ESR first, the first 10 named and the rest counted). Facility-wide: open and overdue CAPA, documents expiring within 30 days, expired and due for review, the elements whose current score cites a document version that has since expired (rule 8, computed from dates), and the survey countdown.
- _Survey countdown._ From the survey cycle's expected date: `soon` within 90 days, `imminent` within 30, `passed` once the date is behind (the cycle needs updating), `unknown` without a date.
- _Trend._ The last 180 days of snapshots, internal and consultant on one percentage axis with the readiness threshold drawn. Time runs left to right in both languages. Values are also given as a table.
- _Who._ Facility-wide `dashboard.view` (owner, quality manager, consultant, viewer) sees everything. A department head or staff member sees only the scores of their own departments: no facility readiness, trend or facility tiles, because readiness is a facility-level verdict.

**As built in M14** (`subscriptions/domain/`, `subscriptions/service.ts`, `subscriptions/jobs.ts`):

- _Feature gates (rule 10)._ Features: consultant assignment, consultant mock surveys, gap assessment and the struggle signal. Hybrid enables the first three; Platform only the struggle signal (a Hybrid tenant already has a consultant). A Hybrid subscription outside its `starts_on`–`ends_on` term counts as Platform. A per-tenant override forces a feature on or off and wins over the matrix. Assigning a consultant to a tenant without the feature is refused.
- _Struggle signal (rule 9)._ The `signals` job runs at 23:55 Riyadh for every tenant with the feature, per facility that has at least one framework edition. Reasons: an ESR element **not met** in any edition (not merely unverified, which the dashboard already flags), more than `maxOverdueCapa` (5) overdue CAPA items, or a survey expected within 90 days while the weakest edition scores below the readiness threshold (0.8). Any reason raises an `offered` request, unless one is still waiting for an answer or the last offer is under 14 days old. The offer shows on the dashboard and on the requests page; nothing is emailed.
- _Service requests._ The facility creates a request (`open`) or accepts an offer, choosing its kind (`offered → open`), dismisses an offer (`offered → dismissed`), and can withdraw an open request until the platform starts it (`open → cancelled`). The platform team starts (`open → in_progress`), completes (`in_progress → done`) or cancels (`open|in_progress → cancelled`), optionally with a note the facility sees. Moves are guarded on the current status, so two people acting at once cannot both win. Every move is audited.
- _Who._ `service.request` (owner and quality manager, facility-wide) asks and answers. The subscription and assigned consultants are shown to whoever has `subscription.view`. The platform admin manages tiers, the consultant flag (revoking it ends every live assignment) and assignments, and works the request queue; the admin sees tenant and facility names, subscriptions and requests, never compliance data. The admin flag itself stays CLI-only.

**Record sources** (after M17; `records/domain/measure.ts`, `records/read-table.ts`, `records/service.ts`, `records/jobs.ts`, `/records`):

- _Why._ Staff already record most of what a surveyor asks for, in a hospital system, a spreadsheet or a paper register that is later typed up. Asking them to enter the same rows again in the platform doubles their work, and many target facilities run local systems with no known API. So the platform takes the export they can already produce, and no vendor integration is needed.
- _Mapping._ The quality team uploads a sample file once; only its headers and up to 30 distinct values per column are read and nothing is stored. They choose the value column, an optional date column and, for a share or a count, which entries count (for example «Completed»). Headers are compared trimmed and case-insensitively. A column whose header names a patient, a medical-record number or a date of birth is refused outright.
- _Figure._ `share` = rows whose value is one of the chosen entries ÷ rows in the period; `count` = such rows (every row when no entries are chosen); `average` = mean of the numeric values. With a date column only rows dated inside the period count; rows with an unreadable date or (for an average) a non-number are skipped and reported with their line numbers. Dates are read as ISO, day-first `DD/MM/YYYY` (Arabic-Indic digits too) or Excel serial numbers. No row in the period is an error, never a figure of 0. Values are kept to 4 decimals; a share target is typed as a percentage.
- _Upload._ Excel (`.xlsx`, first sheet) or UTF-8 CSV, up to 10 MB, 20,000 rows and 100 columns, type checked from the bytes. Only a period that has ended can be uploaded (Riyadh day). Every upload needs the PHI attestation and its text is scanned like a document (decision 10); a hit stops it until the uploader confirms. A file that lacks a mapped column is refused with the missing names, so a renamed column never yields a wrong figure. The file is kept with its figure, because it is what a surveyor asks to see behind the number. The newest upload for a period is its figure; older ones are shown as replaced.
- _Target._ A figure below its target (or above it, for an at-most target) sends an immediate `recordBelowTarget` notice to the quality managers and the source department's heads. Changing a source's method or target later does not rewrite figures already uploaded.
- _Reminders._ From 5 days after a period ends, a source with no upload for it is overdue. The daily `reminders` job sends `recordUploadDue` (digest) to the department's heads, or to the quality managers when the source has no department or the department has no head, once per source and period. Periods before the source was created are never asked for.
- _Evidence (rule 1)._ In the score form, evidence of kind `kpi` can cite a figure from the last three periods of a source in the same facility; it then needs no note. Figures from sources linked to the element are offered first.
- _Paper logs (batch 2, `records/domain/paper.ts`)._ The department that keeps a paper log keeps it. A source set to `paper` takes, once a period, two figures that the department head counts from the page. For a share these are the rows met and the total. For a count they are the cases and the rows checked. For an average they are the mean reading and the number of readings. They must be whole numbers, the count no more than the total, and a total of at least 1. An optional photo of the signed page can come with them. Figures with a photo are stored as `photo`, and figures without one as `manual`. Figures and photo together are evidence like any other figure, and each is labelled as coming from the paper log (or typed in without a photo) wherever it is shown or cited, so a surveyor knows what stands behind it. Like document images, photos are not scanned for patient data: the attestation is required with every photo, and the screen says to photograph only logs that name no patient. A paper source is reminded from its first period, because it has no columns to map first. A file source refuses paper figures and a paper source refuses files (`wrongInput`), so each source keeps a single kind of evidence.
- _The platform's template (batch 2, `records/template-file.ts`)._ For a department whose system cannot export, the quality team sets a file source to the platform's template instead of mapping a sample. The template's columns are fixed and bilingual in one header («التاريخ / Date», «النتيجة / Result» or «القيمة / Value», and «ملاحظة / Note»). The quality team lists the result's entries: those that count, then the rest. A share needs at least one that counts and one that does not, or it could only read 0% or 100%. Any mapped file source offers an `.xlsx` to download with its own columns. The workbook has a drop-down of `value_options` kept on a hidden sheet (a typed list is capped at 255 characters), date and number checks on 1,000 rows, and instructions on a second sheet, because uploads read only the first sheet. A filled template is uploaded like any export. Stored entries (`value_options`, `match_values`) are scanned for patient data before they are saved.
- _Who._ `record.manage` (owner and quality manager, facility-wide) creates, edits and stops sources, sets the mapping and links elements. `record.upload` adds department heads for their own department's sources; staff do not upload, so each figure has a named, accountable person. Reading follows `dashboard.view` for the source's scope. Downloads are signed URLs (5 minutes) after the same check. Every change and upload is audited; a PHI confirmation also writes `phi_override`.

**Payment gateway settings** (after M17; `payments/domain/gateway.ts`, `payments/service.ts`, `lib/secrets.ts`, `/platform/payments`):

- _Scope._ Settings only: which gateway, which mode, which keys. Nothing is charged yet, and tiers are still set by hand; charging builds on an enabled gateway later (phase 2). Both Saudi gateways named in the roadmap are supported, so the choice can follow whichever merchant account is opened.
- _Fields._ Moyasar: publishable key and secret key (required), webhook secret token (optional). HyperPay (COPYandPAY): entity ids for Visa/Mastercard and for mada, and the access token (required); an Apple Pay entity id and the webhook decryption key (optional). mada is required at HyperPay because it is a separate entity there and the card most Saudi facilities pay with.
- _Rules (unit-tested)._ A value of the wrong shape is refused. Moyasar keys carry their mode (`pk_test_`, `sk_live_`…) and must match the gateway's mode, so a test key can never sit in live mode (no money taken) nor a live key in test mode (real money during a trial). A gateway can be enabled only when it has no such problem and every required field is set. One gateway is enabled at a time: enabling one turns the other off (partial unique index), and an enabled gateway must stay complete, so removing a key or switching mode without new keys means turning it off first.
- _Secrets._ Encrypted in the app with AES-256-GCM under `PAYMENT_SECRETS_KEY` (32 bytes, base64; not in the database), with the provider name as additional data so a ciphertext copied to the other row does not decrypt. They are never sent back to the browser: the form shows the last 4 characters, a blank field keeps the stored value, and only optional secrets can be removed. If the key changes, the page says the stored secrets cannot be read and a save must retype the required ones. Without the key the app runs and the page explains why it cannot save.
- _Who and audit._ Platform admin only. `payment_gateway` is not tenant-owned; the app role has no grant on it, and all access goes through the system connection. Every save (`update`, with the names of the secrets that changed, never values), enable (`activate`) and turn-off (`revoke`) is written to the platform audit chain.

**As built in M15** (`surveys/domain/report.ts`, `surveys/service.ts`, `surveys/ui/report-html.ts`, `lib/pdf.ts`):

- _Who runs it._ `mockSurvey.run` per §6: the quality manager runs internal surveys, an assigned consultant runs consultant surveys, and a consultant survey also needs the `consultantMockSurvey` feature (rule 10). The owner and viewers can read surveys but not run them. A mock survey covers every applicable element of one edition.
- _Lock (decision 6)._ Submitting raises findings like any assessment. An **internal** mock survey is a rehearsal: it does not update `element_status`, so the internal series and readiness do not move. A **consultant** survey updates the consultant series (decision 7). Neither verifies findings (rule 7): the facility's own later check does that.
- _Report._ Issued once per locked survey, in Arabic and English together, by whoever runs that kind of survey or a facility-wide `assessment.score` holder (owner or quality manager). The verdict applies rules 3 and 4 to what was seen on the day: an ESR element below full compliance makes it _not ready_ (or _at risk_ when the edition does not let ESR block readiness), then the score threshold. Overdue CAPA is left out on purpose; it is the facility's live state, not part of the survey. Findings are ordered by severity then element code, and every element's level is listed.
- _Printing._ The report is HTML with the fonts inlined, printed to A4 by headless Chromium (`playwright-core`) with JavaScript disabled and every network request refused. Each PDF goes through the upload checks (attestation and PHI scan of its text) before it is filed; a PHI hit stops the export until the surveyor confirms. `PDF_RENDERER=fake` swaps in a text-only PDF for integration tests; `PDF_CHROMIUM_PATH` points at a system Chromium when Playwright's own is not installed.

**As built in M8** (`documents/domain/`, `documents/service.ts`):

- _Document lifecycle (rule 8)._ An approved version is _current_, _due for review_ from its review date (still in force: review is a reminder), and _expired_ the day after its expiry date (a cut-off). Only a current or review-due version of a document that is not retired can be cited; an expired one is refused. Dates must run effective → review → expiry. A rejection needs a comment. Uploaders may approve their own version; the audit event records `selfApproved` so a reviewer can see it. Review and expiry reminders arrive with the notification jobs (M10): review-due and expiring-soon (30 days before expiry) go into the daily digest, and expiry is an immediate notice, to the document owner, quality managers and facility owners. Showing the elements whose cited document has expired moves to the M13 readiness view, which computes it from the dates rather than storing a flag.
- _Files._ The type comes from the file's bytes (PDF, Word, Excel, PNG, JPEG), not its name. The same file cannot be uploaded twice to one document (SHA-256).
- _PHI guard (decision 10)._ Every upload needs the attestation. Text is extracted from PDF and Word files and scanned for a 10-digit national ID or Iqama number (starting 1 or 2, Arabic-Indic digits included), a medical-record or patient number after its label, and a date after a date-of-birth label. A match stops the upload until the uploader confirms the file holds no patient data; the confirmation is audited (`phi_override`, kinds and counts only). Images and spreadsheets are not scanned; the attestation covers them.
- _Who._ `document.upload` and `document.approve` per the matrix in §6; linking follows upload, retiring follows approve. Every member of the facility can read its documents and download them.

**As built in M9** (`findings/domain/capa.ts`, `findings/service.ts`):

- _CAPA lifecycle (rule 7)._ `start` (open → in progress), `complete` (open or in progress → done; needs evidence and a closure note), `cancel` (needs a reason) and `reopen` (done → in progress; needs a reason, refused once the finding is verified). A due date is never in the past when set or moved; moving it needs a reason, kept in the audit log. Evidence is an approved document version in force (rule 8) or an http(s) link.
- _Finding status._ Derived from its actions on every change: `open` with no live (non-cancelled) action, `closed` when every live action is done, `in_progress` otherwise. `verified` is final.
- _Verification._ Submitting an assessment verifies each `closed` finding on an element it scores at full compliance (normalized 1) with a score saved after the finding closed. A department assessment verifies only that department's findings; a facility-wide one verifies any. A finding that is still open is not verified by a good score: its actions must be closed first.
- _Escalation schedule._ Level 1 from the first day overdue (the owner), level 2 from 7 days (adds the quality manager), level 3 from 14 days (adds the facility owner). M9 shows the level on the action; M10 sends the notices, each level once, and a job that missed days catches up by sending every level reached.
- _Readiness._ Overdue actions are counted across the facility for rule 4.
- _Who._ Planning (create, reschedule, cancel, reopen) follows `capa.create` for the finding's scope. Starting, adding evidence and completing are for the owner (`capa.closeOwn`) or a planner; the audit event records `closedByOwner`. An action's owner can read its finding even outside their department. Owners must be members of the facility with a role other than viewer.

## 5. Multi-tenancy and isolation

- **Layer 1, application:** each request resolves a `TenantContext { tenantId, userId, facilityIds, roles }` from the session. Repositories take the context and always filter by `tenant_id`. There is no raw Prisma access outside `repo.ts` files (lint rule).
- **Layer 2, database:** RLS is enabled and forced on every tenant-owned table with the policy `tenant_id = app_current_tenant()`, which reads `app.tenant_id` and returns NULL (no rows) when it is unset. `withTenant()` in `src/lib/db.ts` wraps each unit of work in a transaction that runs `SELECT set_config('app.tenant_id', $1, true)`. Four database roles keep privilege low: `mustamir_app` (the app, no `BYPASSRLS`, cannot write `subscription` or change `audit_event`, cannot read the auth tables), `mustamir_auth` (Better Auth and the identity module only: `app_user` and the `auth_*` tables, nothing tenant-owned), `mustamir_system` (`BYPASSRLS`, used through `withSystem()` for platform-admin work and cross-tenant jobs, always audited), and the schema owner (migrations only). `app_user` is global, but a tenant sees only users who hold a membership in it. Before a request knows its tenant, `withoutTenant()` runs as the app role with no tenant set, where only two `SECURITY DEFINER` lookups return data: a user's own memberships (`app_user_memberships`, keyed by the verified session's user id) and an invitation by the hash of its secret token (`app_find_invitation`). Foreign keys between tenant-owned tables are composite (`tenant_id, id`), so a row can never reference another tenant's row.
- **Consultants** are platform users. They receive a scoped context only for facilities with an active `ConsultantAssignment` on a Hybrid tenant.
- **Storage keys** are prefixed `tenants/{tenantId}/facilities/{facilityId}/...`. A signed URL is issued only after a service-level permission check, and it lasts 5 minutes.
- **Tests:** an isolation suite creates two tenants and asserts that every repository and every route handler returns nothing, and cannot write anything, across the boundary. It also covers raw SQL under RLS.

## 6. Security model

**Roles** (per facility `Membership`, optionally narrowed to a department):

| Permission                             | Owner | Quality mgr | Dept head | Staff        | Consultant*   | Viewer |
| -------------------------------------- | ----- | ----------- | --------- | ------------ | ------------- | ------ |
| Facility settings, users, subscription | ✓     | users only  | –         | –            | –             | –      |
| Service requests (ask the platform)    | ✓     | ✓           | –         | –            | –             | –      |
| Self-assessment: score                 | ✓     | ✓           | own dept  | –            | –             | –      |
| Tracer: run                            | ✓     | ✓           | own dept  | ✓ (assigned) | –             | –      |
| Tracer: templates                      | ✓     | ✓           | own dept  | –            | –             | –      |
| Mock survey: run and lock              | –     | internal    | –         | –            | ✓             | –      |
| Committees: manage, record meetings    | ✓     | ✓           | –         | –            | –             | –      |
| Record sources: set up, map columns    | ✓     | ✓           | –         | –            | –             | –      |
| Record sources: upload a period        | ✓     | ✓           | own dept  | –            | –             | –      |
| Documents: upload                      | ✓     | ✓           | own dept  | ✓            | –             | –      |
| Documents: approve                     | ✓     | ✓           | –         | –            | –             | –      |
| CAPA: create and assign                | ✓     | ✓           | own dept  | –            | ✓ (recommend) | –      |
| CAPA: close own item                   | ✓     | ✓           | ✓         | ✓            | –             | –      |
| Dashboards and reports                 | ✓     | ✓           | own dept  | own dept     | ✓             | ✓      |
| Audit log view                         | ✓     | ✓           | –         | –            | –             | –      |
| Data export (whole organization)       | ✓     | –           | –         | –            | –             | –      |

\* Only on assigned Hybrid facilities. The platform super-admin manages frameworks, tiers and assignments and has no default access to tenant data. Support access must be granted explicitly per tenant and is time-limited and audited.

The policy lives in one place, `tenancy/domain/policy.ts`, as `can(ctx, action, resource)`. It is covered by a table-driven test that mirrors this matrix. "Own dept" means the record's department equals the department on the membership; a record with no department (facility-wide) is out of scope for a department-scoped role.

**Granting roles** never raises anyone above the granter: an owner can grant every role, a quality manager can grant department head, staff and viewer only (appointing a quality manager or an owner is a leadership decision), and nobody else can grant roles (`assignableRoles`).

**Invitations** (tenancy module): an invitation is a one-time link into one facility role, valid for 7 days. Only a SHA-256 hash of the token is stored. Re-inviting the same person to the same role revokes the earlier link. Whoever accepts must be signed in with the invited email (case-insensitive), which also marks that email verified. Someone who signs up without an invitation creates their own organization and becomes owner of its first facility (`createOrganization`, allowed only while they belong to no facility); the tier starts as Platform and is changed by the super-admin.

**Other controls**

- MFA (TOTP) is **required** for owner, quality manager, consultant and super-admin, and optional for others. The app sends such a user to enrolment before any page renders; enrolment shows 10 single-use backup codes. Session idle timeout is 30 minutes (sliding, refreshed at most every 5 minutes) and absolute timeout 12 hours from sign-in. Passwords are 12–128 characters, hashed with argon2id (m=19 MiB, t=2, p=1). Five wrong passwords in a row lock the account for 15 minutes (further attempts do not extend the lock, so an attacker cannot keep a user out indefinitely); wrong TOTP codes have their own lockout (10 attempts, 15 minutes). Auth endpoints are rate-limited per client IP. Sign-ins and lockouts are written to the audit log of every tenant the user belongs to.
- **Encryption:** TLS everywhere, Postgres storage encryption, and server-side encryption on the object store. Files are never served from a public bucket.
- **Audit log:** an append-only `audit_event` table. A DB trigger rejects UPDATE and DELETE. Each row stores a SHA-256 hash chained to the previous row per tenant, and a verification command checks the chain. It covers scores, evidence, approvals, CAPA status, role changes, exports and logins.
- **PDPL and data minimization:** no patient fields exist anywhere in the schema. Uploads require an attestation checkbox. The server extracts text (PDF and DOCX) and scans it for Saudi national ID or Iqama numbers (10 digits starting with 1 or 2), MRN or medical-record labels, and dates of birth near names. A hit blocks the upload until the user confirms the content is redacted, and the confirmation is audited. Data processing records and a retention policy are kept per tenant, and tenant data can be exported or deleted.
- **NCA ECC alignment** (design-level): least privilege, centralized logging, backups, vulnerability scanning in CI (`pnpm audit`, CodeQL), and a secrets policy (no secrets in the repo, `.env.example` only).
- **Security headers:** strict CSP, HSTS, `frame-ancestors 'none'`, and SameSite=Lax cookies plus CSRF protection on mutations.

**As built in M16:**

- **Audit log viewer** (`/audit`, `governance/service.ts`): the organization's log, newest first, 50 per page, filtered through the URL by action, record type, person and Riyadh day, with an integrity check of the chain on top. The log and the export are kept per tenant, not per facility, so both need their permission in **every** facility of the organization: a quality manager of one clinic in a group cannot read the other clinics' history. Entries made by the platform team show as "Platform team" and job entries as "System".
- **Chain verification:** `pnpm audit:verify` checks the platform chain and every tenant's chain through the system connection and exits 1 if any is broken.
- **Data export** (`data.export`, owner of every facility): a POST from Settings returns one ZIP with a JSON file per tenant-owned table (`governance/domain/export.ts`; a test fails when a table with `tenant_id` is missing from the list), `people.json` (id, name, email, locale), every document file and a bilingual README. Passwords, sessions, TOTP secrets and invitation token hashes are left out. It is built in memory, which suits small and medium facilities; a very large tenant would need a background job. Limited to 3 an hour and audited as `export` on `tenant`.
- **Security headers** (`lib/security-headers.ts`, applied in `next.config.ts` to every path): CSP with `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`; `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, a restrictive `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and HSTS (2 years) plus `upgrade-insecure-requests` when `APP_URL` is https. `X-Powered-By` is off. **Deviation:** scripts allow `'unsafe-inline'` instead of a per-request nonce, because nonces force every page to render dynamically and so are incompatible with Partial Prerendering (Cache Components). Everything else is limited to the app's own origin, so an injected script cannot load code or send data elsewhere.
- **Rate limits:** Better Auth limits sign-in (10/min), sign-up (5/min) and TOTP and backup-code checks (10 and 5/min) per address, in memory, in production builds; the reverse proxy must overwrite `X-Forwarded-For`. The app's own limits (`lib/rate-limit.ts`) are per person and kept in Postgres (`rate_limit_bucket`, reachable only through the `SECURITY DEFINER` function `app_rate_limit_hit`), so all instances share them: uploads 30 per 10 minutes, download links 120 per 10 minutes, mock survey reports 10 an hour, data exports 3 an hour, invitations 30 an hour, service requests 10 an hour. A refusal shows "try again later" (or HTTP 429 on the download route). `RATE_LIMITS=off` turns the app's limits off for local experiments.
- **Session timeout:** unchanged rules (30 minutes idle, 12 hours absolute). The page now warns 2 minutes before the idle limit, offers "Stay signed in", and signs out at the limit, so a screen left open in a clinic stops showing compliance data.

**As built in M17:**

- **Demo tenant** (`prisma/seed/demo-tenant.ts`, run by `pnpm db:seed`, skipped when `NODE_ENV=production`): the fictional «مستوصف النور التجريبي» on the Hybrid plan, with five departments, a person for every role and six months of history. People sign up through Better Auth; those who need a second factor are enrolled in TOTP, and every sign-in detail goes to the gitignored `.demo-credentials.json` (`pnpm demo:code` prints current codes). The history is lived, not inserted: the seed calls the services day by day with `now`, so the immutability triggers, the scoring and CAPA rules and the nightly snapshot apply as in production. Columns stamped with the database's `now()` are then moved to the simulated time through the owner connection with triggers off; `audit_event` and `compliance_snapshot` are left alone (the audit time is part of the hash chain). See [ACCEPTANCE.md](ACCEPTANCE.md).
- **Trend table:** with months of nightly points the table view scrolls, so its container is a focusable, labelled region (axe `scrollable-region-focusable`).

## 7. i18n, RTL and dates

- `ar` is the default and the first locale. All UI strings live in `messages/{ar,en}.json`. A CI check fails when the two files have different keys.
- `<html lang dir>` is set from the locale. Only logical Tailwind utilities are used, and icons that imply direction (arrows, chevrons) flip with `rtl:` variants.
- Mixed-direction text (codes such as `DEMO-LD.1.2` inside Arabic) is wrapped in `<bdi>`. Numbers use Latin digits by default, with Arabic-Indic digits as a user preference.
- Dates are stored in UTC and displayed in `Asia/Riyadh`. Gregorian is the default. A user preference adds the Hijri date (Umm al-Qura) next to it via `Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura')`.
- Imported standards text is shown in the user's locale. If that translation is missing, the other language is shown with a "translation missing" badge.

## 8. Notifications

`notifications.notify(tx, ctx, notices)` stores in-app notices inside the caller's transaction. Each notice carries a `dedupeKey`; a duplicate is ignored. Templates are per type and per locale (`notifications.types.*` in the message files) and are rendered when shown or emailed, so a notice reads in whichever language the reader uses.

**As built in M10:**

- **Types and priority.** `capaAssigned`, `capaOverdue` and `documentExpired` are immediate. `documentReviewDue` and `documentExpiring` go into the daily digest. Record sources add `recordBelowTarget` (immediate) and `recordUploadDue` (digest, sent by the `reminders` job).
- **Email.** Every minute, `deliver` claims pending immediate notices (`FOR UPDATE SKIP LOCKED`) and emails each one, unless the person turned immediate email off (it then waits for the digest) or turned all email off (skipped). At 07:00 Riyadh, `digest` sends each person one email listing all their still-pending notices. A notice already read in the app is not emailed. A send error is retried on later sweeps, up to 3 attempts, then marked `failed`.
- **Jobs.** `reminders` runs at 06:00 Riyadh: document review and expiry reminders, then CAPA escalation. Each job reads the tenant list through the system role, then works tenant by tenant inside `withTenant`, so RLS still applies. One tenant's error does not stop the others.
- **Worker.** `pnpm worker` runs pg-boss (schema `pgboss`, created by the migration because the system role cannot create schemas) with its cron schedules (M13 added `snapshots` at 23:50, M14 `signals` at 23:55). `pnpm jobs:run <job>... [--now ISO]` runs jobs once without the queue, for catching up after downtime and for tests with a fake clock.
- **Channels.** In-app and email (SMTP via `lib/email`). `SmsChannel` and `WhatsAppChannel` are stubs that report "not configured"; no phone numbers are stored until a KSA provider and a PDPL basis for holding staff numbers are agreed.
- **UI.** A bell in the header with the unread count, an inbox at `/notifications` (opening a notice marks it read), and per-person email preferences on the same page.

## 9. Standards import

`standards/import` accepts CSV, XLSX or JSON in our documented schema (`docs/IMPORT_FORMAT.md`, written in milestone M4). The flow is upload, validate (Zod, with row-level errors), preview a diff against the current edition, and commit as a **new framework edition** in `draft` status, which an admin then activates. A framework cannot be activated without a `license_note` (also a DB CHECK), and a partial unique index allows one live edition per code; activating a draft retires the previous live edition in the same transaction. Retired editions stay readable for past assessments. Valid uploads are staged in `framework_import` with their report, so the admin commits exactly what was previewed; files with errors are never stored. Only the platform admin imports (`/{locale}/platform/standards`, MFA required); the flag is granted from the command line with `pnpm platform:admin <email>` and audited. Library writes go through the system role and are written to the platform audit chain. The repo seeds only `DEMO-*` placeholder content (`pnpm db:seed`).

- _Programmes (2026-10-22)._ `program` follows the list of national-standards programmes on CBAHI's portal: hospitals, primary care, laboratories and blood banks (kept as `lab` and `blood_bank`), ambulatory centres and polyclinics, dental, home care, acute coronary syndrome services (`acs`) and seasonal hospitals. The six programmes CBAHI lists as in preparation (mental health, diabetes, stroke, rehabilitation, oncology, dialysis) are accepted already, so an edition can be imported when it is published. Codes and labels are ours; the list is only programme names, never standards text. Seasonal hospitals got their own facility type (`seasonal_hospital`, suggested programme `seasonal_hospital`). Service programmes such as `acs` are not suggested from any facility type: they are surveyed inside a hospital, so the owner adds them next to the hospital programme. Scoping a service framework to one department, and the seasonal active period (Phase 2 `SeasonalCycle`), are not built yet.

## 10. Testing strategy

- **Unit (Vitest):** everything in `*/domain`. That covers scoring, roll-up, ESR and readiness, expiry, CAPA transitions, escalation schedule, feature gates, the struggle signal, the policy matrix, tracer sampling and the PHI scanner.
- **Integration (Vitest + real Postgres in Docker):** repositories, RLS, tenant isolation, audit immutability and import.
- **E2E (Playwright):** the definition-of-done journeys in Arabic and English, with tracers on a mobile viewport (Pixel 7). Axe accessibility checks run on key pages.
- CI (GitHub Actions) runs lint, typecheck, unit, integration and e2e on every PR.
