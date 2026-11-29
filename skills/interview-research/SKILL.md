---
name: interview-research
description: Find and verify publicly reported interview questions and practical tasks for a specified company and position, using the evidence-first methodology established by the EPAM research. Invoke with /ir <company> | <position> | <preferred location>.
---

# Interview Research

## Invocation

Recognize `/ir <company> | <position> | <preferred location>` as an agent-level alias, not a registered CLI or application command. The company and exact position are required; location defaults to Bulgaria when omitted. An optional vacancy URL can be supplied separately. Preserve the role title verbatim, including parenthesized seniority, business unit and team (for example, `(Senior) Java Developer (flexhub)`).

## Purpose and boundaries

Collect as many **specific, publicly reported questions and practical interview tasks** as can be supported by inspected evidence for the requested company. Capture provenance, uncertainty, independence and frequency. Reproduce the successful EPAM research approach rather than making a speculative topic-based question bank.

Do not author answers, solutions, hypothetical questions or flashcards. Do not treat a vacancy's technology list as evidence that particular questions were asked. Research and subsequent flashcard preparation are separate workflows.

## Research sequence

1. **Target context.** Inspect the exact vacancy if provided or find a reliable matching vacancy when feasible. Record company, exact role, team, advertised location, responsibilities and technologies as **context only**.
2. **Broad discovery first.** Search company + exact role + interview experience/question/task terms. Search company variants, team/unit identifiers, translated role names and languages. Prioritize preferred location, then other locations in that country, Europe and elsewhere. This is an order of attention, not a geographic exclusion. Include credible reports for related roles and other/unknown seniority, while preserving the *reported* role. Do not impose a fixed historical date range.
3. **Inspect sources, not snippets.** Inspect original or attributable interview accounts (e.g. Glassdoor, LeetCode, candidate blogs, forums, LinkedIn, GitHub, video reports). Follow references, identify original/mirrored reports, and log blocked, generic, unattributable and otherwise rejected sources. Search snippets alone are never sufficient for verified question admission.
4. **Extract evidence.** Admit concrete explicitly reported questions, specific comparisons and actual interview exercises that can be attributed to the company. Preserve the specific task requirements that are supplied, including inputs/outputs/constraints/code when available and legally reproducible. Do not reconstruct questions from broad topic mentions; do not invent missing task details. Distinguish exact wording, faithful paraphrases and NDA-modified/published adaptations, using precise source locators.
5. **Iterate broadly.** Work in documented batches; add new questions, identify further *independent* instances and search additional geographic, linguistic, role and source avenues. Use emerging technologies or topics for targeted follow-up **without narrowing general discovery**. No predefined technical category, category quota, fixed number of queries or fixed number of reports may filter out admissible evidence. Do not stop just because a numerical target has been reached.
6. **Deduplicate.** Merge substantively equivalent specific prompts, not all questions mentioning the same technology. Preserve each evidence record. One candidate's multi-round process counts once per specific question; mirrors/reposts count once; distinguish multiple interviews on one URL. Maintain stable IDs. Do not inflate independently countable occurrences based on uncertain identity.
7. **Validate separately.** Critically review company attribution, faithful wording, source/interview relationships, duplicate handling, dates (interview versus publication versus access), locations, type, countability and occurrence counts. Recompute statistics from the authoritative dataset; check JSON syntax, unique IDs, cross references and generated Markdown. Document corrections, ambiguous reports, access limits and unfinished leads.
8. **Release honestly.** Continue while useful leads can be investigated within available execution limits. If the search ends before demonstrated saturation, label the output a **bounded public-source release**, not exhaustive. Document what was actually searched and what remains unresolved. A self-review is not an independent external audit.

## Evidence admission rules

- Prefer direct, clearly attributable candidate interview accounts; other source types are allowed only to the extent their evidence supports the specific interview question and company attribution.
- Exclude generic preparation banks, AI-generated questions, vacancy-derived guesses, search-only excerpts, inaccessible question text, broad topic labels and mixed-company lists with unresolvable attribution.
- Unknown interview location, date, seniority or candidate identity is **not** grounds for fabricating details or automatic exclusion when the actual question attribution is supported.
- Do not infer location from candidate nationality, author profile, publishing location or interviewer country.
- Keep the reported seniority and title; never relabel a junior, middle or unknown-level interview as senior.
- 'Verified' means the public evidence was inspected, **not** independent verification that the interview actually happened or that a candidate is authentic.
- `occurrenceCount` counts unique countable interview processes in *this discovered corpus*, never the predicted probability of an interview question.

## Categorization

Discovery comes before categorization. Categories are optional descriptive metadata and **never admission filters**. If the original research JSON schema or downstream tooling expects `primaryCategory` and `tags`, derive them from discovered question content; allow previously unseen categories. Do not impose EPAM's eight categories or numerical targets on a different company. No question may be excluded or fabricated to fill category coverage.

## Stable research records and output contract

Preserve the EPAM research archive's five-file structure and its version-1.0 JSON field conventions for compatibility, using the supplied reference archive if available:

- `questions.json`: `schemaVersion`, `datasetId`, `generatedOn`, `questions`. Each question: stable `id`, `type` (`Question`/`Task`), `question`, optional `description`, optional derived `primaryCategory`/`tags`, `researchClassification`, `wording`, `originalWording` and status, `frequency` (`occurrenceCount`, independent `interviewIds`, unresolved possible occurrences), `provenance` (`sourceId`, `interviewId`, exact evidence locator, confidence, verification and wording status), review status and unresolved issues.
- `sources.json`: `schemaVersion`, `datasetId`, `researchMetadata`, `sources`, `interviews`. Track source URLs/titles/platform/authors, accessibility, dates and date precision, verified versus duplicate status, supported question IDs; interview-process IDs, reported role/seniority, country/city, independent countability and interview/publication dates. Derive summary statistics from these records. For absent category targets, use an empty target mapping rather than assuming EPAM category quotas.
- `catalog.md`: human-readable catalog generated from authoritative JSON; questions/tasks and evidence, *not answers*.
- `research-report.md`: scope, vacancy context, counts, geographic/seniority/date coverage, reported common questions, QA findings, limitations, saturation status and remaining leads. Descriptive topic coverage may be included only after discovery.
- `research-log.md`: **actual** executed queries, batches, source-level decisions, new unique records, extra independent occurrences, excluded sources and outstanding research leads. Never invent a search or inspection.

Package these five UTF-8 files into `<company>-<position>-interview-research.zip`, using a filesystem-safe slug. Make sure the outputs are consistent and actually generated before claiming success. Do not copy EPAM-specific numbers, company classifications, IDs, web reference handles or source evidence into a new research dataset.

The original EPAM archive is a *reference example*, not a source of Commerzbank evidence. If a local reference is absent, rely on this contract and clearly disclose schema-level compatibility limitations rather than inventing unseen details.

## Handoff and separation of concerns

A research ZIP is **not** directly an importable Planerox Flashcards deck. Any translation, pedagogical ratings (priority/probability), answer generation, card tags/types or import conversion is a separate downstream step. Preserve verified provenance and stable IDs across handoff.

## Example

`/ir Commerzbank | (Senior) Java Developer (flexhub) | Bulgaria`
