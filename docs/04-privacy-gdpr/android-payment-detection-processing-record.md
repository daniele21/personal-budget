# Android Payment Detection Processing Record

## Status

- Processing state: synthetic M3-M8 path implemented through encrypted
  candidate storage, minimized bridge, redacted Aura notification, local
  review and verified canonical acceptance; real payment-notification
  processing prohibited
- Engineering direction: approved
- Real-user processing: prohibited until privacy-owner approval
- Last reviewed: 2026-07-28
- Tracker: [`11-android-payment-detection-progress-plan.md`](../00-discovery/11-android-payment-detection-progress-plan.md)
- Feature spec: [`android-payment-detection-mvp.md`](../specs/android-payment-detection-mvp.md)
- Play/disclosure draft:
  [`android-payment-detection-play-draft.md`](./android-payment-detection-play-draft.md)

This is an engineering governance record, not legal advice or certification.

The legal-source register required by `AGENTS.md` is not present in this repository. No legal conclusion has therefore been validated against an authoritative project baseline; lawful basis, role allocation and DPIA outcome remain blocked on the privacy owner.

The implemented M3 boundary is documented in
[`android-payment-detection-security.md`](../01-architecture/android-payment-detection-security.md).
It processes a Firebase UID transiently only to install a Keystore-backed
hashed owner boundary. M4 tests read only a static synthetic notification from
the repository-controlled test APK. M5 converts that static fixture into a
structured result using deterministic rules. M6 stores the resulting candidate
locally with authenticated encryption. M7 exposes a minimized in-process DTO
and emits a redacted private notification for exact synthetic matches. M8
keeps the pending queue outside canonical financial storage until the user
confirms reviewed values and persistence is read back successfully. No real
notification content is read and no off-device transfer is added.

## Processing Activity

Optional on-device monitoring of notifications posted by supported and explicitly user-selected Android payment applications for the purpose of preparing a transaction candidate that the user may review, edit, confirm, or ignore.

The system notification-access grant applies to the Aura listener as a whole. Aura enforces narrower per-app access in code by checking the package before reading notification extras.

## Purpose

- reduce manual data entry;
- reduce omitted card-payment records;
- prepare a user-controlled expense candidate;
- preserve Aura's local-first model.

Prohibited purposes:

- advertising;
- profiling unrelated to the user's budget;
- credit, eligibility, employment, insurance, or other consequential decisions;
- fraud monitoring of another person;
- training or evaluating AI;
- sale or sharing of notification/app-inventory data;
- background collection without the approved product feature.

## Data Subjects

- the authenticated Aura user;
- potentially another person named in a notification, although the MVP rules should not target messages or transfers that contain counterparties.

The possibility of incidental third-party data strengthens the requirement to exclude transfers, free-form messages, SMS, and unsupported notifications.

## Listener Recovery Processing

Listener self-healing does not add a network recipient, analytics path, or
remote processor. Native recovery reads owner/detection state, Android
listener-grant metadata, and in-process listener-health metadata. Recovery runs
from foreground refreshes, the WorkManager fallback, and a best-effort
one-minute in-process heartbeat while the system-bound listener remains alive;
the heartbeat holds no wake lock. When a live endpoint exists Aura asks Android
for the currently active notification snapshot; otherwise it requests a system
binding repair.

Recovery may re-evaluate at most 128 of the newest currently active
notifications from explicitly selected supported packages inside the existing
14-day candidate horizon and the user's stable recovery window. Package and
selection checks occur before title/text/bigText are accessed. Raw strings
remain in memory for deterministic parsing only and are not persisted, logged,
bridged, transmitted, or added to backup. A bounded in-memory map of technical notification keys and latest processed
post times prevents repeated heartbeat probes from re-reading the same
notification version during one live binding while allowing a newer in-place
update of that key to be reconciled. Snapshot workers recheck the existing
completed-version map after owner/selection admission and before extras access;
no additional content, identifiers, retained fields or persistence. Posted
callbacks retain their existing update behavior; repository fingerprints preserve
idempotency across process/rebind boundaries.
Enabling detection or changing selected sources resets the recovery-window start to that affirmative action;
observing newer callbacks does not advance it past a potentially missed older
payment.

Existing installs can temporarily retain the original Android listener grant.
Aura exposes this as a one-time V2 access upgrade because Android owns listener
filter state and may keep historical alerting-only defaults. Granting the V2
component creates a fresh listener identity with all supported filter types.
After V2 ownership is observed, Aura disables the legacy component and rejects
late legacy callbacks through the effective-generation gate; it does not
transfer or broaden access silently.

## Data Categories

### Ephemeral Input

- source package;
- notification title;
- notification text;
- expanded notification text;
- notification key/ID;
- posting timestamp.

### Persisted Candidate

- random candidate ID;
- hashed owner partition;
- internal source app identifier;
- encrypted and authenticated payload containing amount, EUR currency, optional merchant and occurrence timestamp;
- detection timestamp;
- match tier;
- rule ID/version;
- hashed technical/semantic fingerprints;
- workflow status and expiry;
- short-lived acceptance reservation.

### Final Financial Record

After confirmation, Aura stores a normal transaction with user-reviewed values and a normal UUID. It does not retain bank package, candidate ID, rule, fingerprint, or notification text in the ledger.

### Possible-duplicate review

While the review editor is open, Aura compares the selected candidate in
memory with the already-minimized pending candidates and the user's local
canonical transactions. The comparison uses operation type, amount, currency,
bounded notification time, local calendar date, and existing merchant/title
values. It produces only transient related-item references for the current UI;
no duplicate group, confidence value, provider relationship, or ledger
provenance is persisted, logged, exported, backed up, or sent over the network.
The user must explicitly confirm before keeping a possible duplicate.

### Explicitly Excluded

- OTP;
- balance;
- card number;
- card suffix;
- account number;
- raw notification persistence;
- Firebase token in candidate/detection storage. Android authentication may
  hold a Google ID token transiently in memory while exchanging it for the
  existing Firebase JS session; the native bridge does not persist or log it;
- email in candidate storage;
- screenshots, icons, avatars, notification actions, and remote views.

## Storage Locations

| Data | Location | Backup |
|---|---|---|
| Raw input | Process memory during parsing | Never |
| Candidate payload | Private Room database | Excluded from Aura and Android backup |
| Selected-app settings | Private native preferences | Excluded from Android backup |
| Listener V2 migration marker | Private native preference containing one boolean only | Excluded from Android backup |
| Keystore key | Android Keystore | Not exported |
| Tombstone | Private Room database | Excluded from all backup |
| Confirmed transaction | Canonical Aura AppData | Existing local/archive/opt-in encrypted cloud rules |

## Recipients And Transfers

Planned recipients: none.

Planned off-device transfer of candidate data: none.

Existing Firebase/Gemini code in the application must not receive detection data. Android backup and device-to-device transfer must be disabled or explicitly exclude all Aura/detection storage. If effective exclusion cannot be verified, the "no transfer" conclusion is not satisfied.

No new subprocessor is introduced by the approved design. Google Play distribution and platform operation do not authorize sending candidate content to Google.

## Retention

| Record | Retention |
|---|---|
| Raw notification strings | Parsing duration only |
| Pending candidate | 14 days |
| Ignored candidate payload | Deleted immediately |
| Ignored tombstone | 7 days |
| Accepted/edited payload | Deleted after verified transaction commit |
| Accepted/edited tombstone | 30 days |
| Listener V2 migration marker | Device-local until app-data clear/uninstall; intentionally not owner-scoped because it prevents legacy fallback after V2 access was once granted |
| Failed acceptance | Until deterministic recovery completes |
| Selected-app settings | Until disable, logout, owner change, or reset as applicable |
| Completed registration receipt (private IPC qualification) | One opaque operation ID and owner-session pair in existing owner preferences, until next accepted lifecycle command/local registration or any native purge; unavailable during purge journal |

Retention changes require product rationale, privacy review, tests, and documentation updates.

The bounded registration receipt is proposed for private IPC qualification
only (Plan 36): it allows exact completed-registration readback after detector
process death without persisting Firebase UID, financial content, purge reason
or adding a new recipient or backup path. The current production topology is
unchanged. Privacy-owner/release review remains required before enabling it in
a release. No durable purge receipt is retained after logout/reset/deletion.

## Security Measures

Implemented in M3:

- owner partition derived with HMAC-SHA256 and a non-exportable Android
  Keystore key, without storing Firebase UID, email, or token;
- purge journal and recovery for logout, account change, local reset, and total
  deletion;
- AES-GCM candidate-field primitive with owner, opaque candidate ID, and schema
  version authenticated as associated data;
- bundled WebView assets, exact-origin navigation allowlist, cleartext disabled,
  restrictive CSP, Auto Backup disabled, and exhaustive cloud/D2D exclusions;
- release R8/resource shrinking and Android log stripping;
- no crash-reporting/breadcrumb SDK and no notification fields exposed by the
  M3 bridge.

Implemented in M4-M5 for the synthetic-only path:

- source-package and user-selection gates before notification extras;
- title/text/bigText limited to 512 characters and parsed off the callback
  thread;
- versioned bundled rules with negative-rule priority and no dynamic updates;
- NFKC/whitespace normalization, EUR-only minor-unit parsing, unsafe-regex
  rejection and a repeatable performance benchmark;
- OTP, login, balance, promotion, declined, cancelled and unsupported-operation
  exclusion;
- merchant values resembling card/account identifiers discarded;
- raw and normalized notification strings absent from storage, bridge, logs,
  network, Firebase, Gemini and analytics;
- process/reboot/revocation verification restricted to an API 36 emulator and
  redacted debug counters.

Implemented in M6 for the synthetic-only path:

- private Room schema v1 with no raw notification title/text fields;
- entire structured candidate payload encrypted with AES-GCM and authenticated
  owner, opaque candidate ID, and schema version;
- HMAC technical and semantic fingerprints scoped to the active owner;
- 14-day pending retention, immediate payload deletion on ignore or verified
  acceptance, and 7/30-day bounded tombstones;
- owner-scoped queries, logout/account-change/reset/total-deletion purge, and
  no Android backup, Aura archive, CSV, Firebase, analytics, or network path;
- cleanup at startup/resume and through WorkManager, with no candidate content
  logging or telemetry.

Implemented in M7 for the synthetic-only path:

- minimized bridge snapshots omit raw strings, package names, rule IDs,
  fingerprints, notification keys, and acceptance secrets;
- acceptance token and reserved transaction UUID are returned only by the
  explicit begin-acceptance operation;
- candidate IDs and all workflow arguments are bounded and validated at the
  WebView/native boundary;
- exact matches may emit a private Aura notification whose private and public
  lock-screen versions are both redacted by default;
- Verify deep links carry only an opaque candidate ID; Ignore uses an explicit
  non-exported receiver and does not open the app;
- immutable, URI-unique `PendingIntent` objects prevent action reuse;
- cold start, resume, and live-event hints reconcile against the owner-scoped
  Room snapshot;
- no new processor, network route, telemetry, analytics, or backup path.

Required in later milestones before real-notification processing:

- M9 physical logcat, backup/device-transfer, task-stack, and accessibility
  verification.

### Intesa Sanpaolo engineering connector — 2026-08-03

The product owner selected Intesa Sanpaolo Mobile for the first real-source
engineering connector. The Android package is included through one explicit
manifest query; no broad installed-app permission was introduced. User-provided
UI examples were used only to derive generalized templates. The repository
stores an entirely synthetic/redacted corpus containing placeholder amounts,
merchants, dates, times, and masked identifiers; it does not store the supplied
screenshots or their raw values.

The connector accepts only a fully anchored successful-card-payment template,
including the observed physical-card and virtual-card forms. Card suffixes are
matched only to delimit the template and are not captured into the candidate,
merchant, bridge, log, transaction, archive, or backup. Salary/pension credit,
OTP, login/security, balance, declined/cancelled operation, transfer, incoming
payment, and unsupported-currency rules take priority and produce no candidate.

The connector adds no processor, network path, analytics, telemetry, remote
configuration, or new retention. Formal lawful-basis, DPIA, role-allocation,
security-owner, disclosure, and production rollout approval remain open under
B-006 and the existing release gates; this engineering record is not a legal
certification.

### Google Wallet engineering connector — 2026-08-03

The tester-owner voluntarily supplied one Google Wallet UI example. It was
used only to derive a generalized, fully anchored card-payment template. The
repository contains synthetic merchant, amount, card-label, and suffix values;
the screenshot and its raw values are not copied into source or test fixtures.
Package visibility is limited to the explicit official Google Wallet package.

The connector extracts the EUR amount from the body and the merchant from the
title. The displayed card label and masked suffix are required only as template
delimiters and are not captured, persisted, bridged, logged, exported, or
backed up. Missing-title variants are review-only and do not infer a merchant;
declined/cancelled operations, unsupported currencies, and unrelated Wallet
notifications are rejected by deterministic tests.

This adds no processor, network path, analytics, telemetry, remote
configuration, or new retention. Physical-device QA must validate additional
locale and notification-layout variants before expanding the rule. B-006 and
the existing security, privacy, disclosure, and production gates remain open;
this engineering record is not legal certification.

### PayPal engineering connector — 2026-08-04

The tester-owner voluntarily supplied one PayPal notification screenshot. It
was used only to derive a generalized, anchored completed-purchase template.
The repository contains only synthetic merchant and amount values; the
screenshot and its raw financial value are not copied into source or test
fixtures. Package visibility is limited to the explicit official PayPal
package verified against its Google Play listing.

The connector extracts the EUR amount from the completed-payment body and the
merchant only when the full purchase title exposes it. Collapsed or missing
titles remain review-only and do not infer a merchant. Declined, cancelled,
transfer, promotion, unsupported-currency, and unrelated PayPal notifications
are rejected by deterministic tests.

This adds no processor relationship with PayPal, network path, analytics,
telemetry, remote configuration, or new retention. Physical-device QA must
validate the expanded Android notification fields and additional locale or
layout variants before expanding the rule. B-006 and the existing security,
privacy, disclosure, and production gates remain open; this engineering record
is not legal certification.

Implemented in M9 engineering hardening:

- release tasks fail closed unless all upload-key values are supplied outside
  the repository;
- a bounded verifier rejects a debug-only Google Services client for the
  production package;
- compatible dependency updates were applied without forcing breaking
  downgrades; residual advisories remain release-blocking;
- an operational rollback runbook, physical acceptance matrix and
  Play/Data-Safety/disclosure engineering draft are recorded without claiming
  privacy, security or release-owner approval.
- the disclosure states the accessed notification fields, local purpose,
  non-transfer behavior and user controls before a distinct agree/decline
  action; current official Play User Data and Spyware guidance was reviewed on
  2026-07-28, without implying Play approval.

## User Controls

Before enabling:

- in-app prominent disclosure;
- separate affirmative action;
- system settings grant;
- explicit supported-app selection.

After enabling:

- pause detection;
- add/remove a supported app;
- inspect pending candidates;
- edit, accept, or ignore;
- delete candidates and tombstones;
- open Android settings to revoke listener access;
- local reset;
- total local+cloud deletion;
- logout/account change purge.

The UI must not interpret navigation, back press, dismissal, or an existing system grant as Aura feature consent.

## Rights Handling

### Access

Pending candidates must be visible in the local queue. Tombstone internals do not need user-facing detail but must be included in deletion.

### Rectification

Candidate values can be edited before confirmation. Confirmed transactions use existing edit flows.

### Erasure

Explicit candidate deletion, logout, owner change, local reset, and total deletion purge managed native records. Android system settings revocation alone stops future access but does not replace Aura's deletion control.

### Portability

Pending candidates and tombstones are transient workflow data and are excluded from `.aura` and CSV. Confirmed transactions follow existing archive/CSV behavior as normal transactions.

The privacy owner must confirm whether this distinction satisfies the product's formal access/portability process.

### Restriction/Objection

The user can pause the feature without deleting existing transactions. The feature is off by default and is not necessary to use core budgeting functionality.

## Lawful Basis And Role Allocation

Unresolved governance items:

- controller identity;
- processor/controller role allocation;
- lawful basis;
- processor RoPA/data inventory entry;
- legal-source register;
- end-of-contract handling;
- formal rights-response procedure.

The system permission and in-app affirmative action are product/platform controls. They must not be documented as the GDPR lawful basis until the privacy owner records that decision.

## DPIA Screening

A screening is required because the feature performs ongoing background monitoring of financial notification context.

Factors reducing risk:

- optional and off by default;
- local-only;
- narrow user-selected packages;
- no AI or automated posting;
- no remote recipient;
- no card/account identifiers;
- short retention;
- user review and deletion.

Factors increasing risk:

- financial context;
- broad OS-level notification access;
- background processing;
- incidental unsupported or third-party content if package gating fails;
- possible multi-account/device exposure;
- lock-screen visibility;
- installed-app inventory.

Decision: pending privacy owner. No real-user beta or production release before the decision is recorded.

## Google Play Governance

Before release:

- privacy policy updated;
- Data Safety completed based on actual build behavior;
- prominent disclosure immediately before notification-access settings;
- installed-app visibility limited to finite packages;
- store listing explains the user-facing purpose;
- deletion controls accurately described;
- no spyware-like hidden or unrelated monitoring;
- app signing and developer verification complete;
- screenshots and support content do not expose real financial data.

## Approval Checklist

- [x] Product direction confirms scope and non-scope.
- [ ] Privacy owner records controller/processor role.
- [ ] Privacy owner records lawful basis.
- [ ] Privacy owner completes DPIA screening.
- [ ] Privacy owner updates data inventory/RoPA.
- [ ] Security owner approves threat model.
- [x] Engineering verifies manifest backup disablement and exhaustive source
  exclusions; physical OEM/D2D acceptance remains a release gate.
- [ ] QA verifies zero network requests from detection path.
- [ ] QA verifies no sensitive logcat output.
- [x] Automated instrumentation verifies owner isolation and purge primitives.
- [ ] Release owner completes Data Safety.
- [ ] Release owner verifies prominent disclosure.
- [ ] Release owner verifies package/developer identity.
- [ ] Product/privacy owners approve real-app fixture process.
- [ ] Pilot approval recorded with date and owners.

## Decision Log

| Date | Decision | Owner |
|---|---|---|
| 2026-07-25 | Local deterministic processing, no AI/server/analytics | Engineering direction |
| 2026-07-25 | No card/account identifiers | Product direction |
| 2026-07-25 | EUR card-payment pilot; reimbursements, income, transfers and P2P excluded | Product direction |
| 2026-07-25 | Pending candidates excluded from all backup/archive | Engineering direction |
| 2026-07-25 | DPIA screening required before real-user testing | Engineering/privacy gate |
| Pending | Lawful basis and role allocation | Privacy owner |
| Pending | Real-app fixture approval | Product + privacy owners |
