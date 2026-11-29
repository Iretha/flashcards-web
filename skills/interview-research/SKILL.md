---
name: interview-research
description: Research company-associated interview questions, tasks and topics, or generate a complete Cowork research prompt using /ir agent with configurable time limits.
---

# Interview Research

## Invocation

Recognize `/ir <company> | <position> | <preferred location>` as an agent-level alias, not a registered CLI or application command. The company and exact position are required; location defaults to Bulgaria when omitted. An optional vacancy URL can be supplied separately. Preserve the role title verbatim, including parenthesized seniority, business unit and team (for example, `(Senior) Java Developer (flexhub)`).

## Agent prompt generation mode

Recognize `/ir agent <company> | <position> | <location> | <minMinutes> | <maxMinutes>` before matching ordinary /ir. Generate a complete standalone English prompt for an autonomous research agent (such as Cowork); do not execute research or modify repositories in this mode. Company and position are required. Omitted or empty location defaults to Bulgaria; omitted or empty minMinutes defaults to 5; omitted or empty maxMinutes defaults to 10. Accept positive integer minutes only, with minMinutes <= maxMinutes; ask for correction if invalid. Preserve empty positional fields and accept an optional vacancy URL separately.

The generated prompt must include the exact invocation and target, this skill URL (https://github.com/Iretha/flashcards-web/blob/main/skills/interview-research/SKILL.md), and fully expand all research rules below rather than merely linking to them. Include inclusive source admission, topic collection, geographic and language expansion, iterative search, provenance, deduplication, completion gate, audit and six-file ZIP deliverables. Instruct the agent to start autonomously and not modify GitHub.

Set minimum active research duration to minMinutes and maximum total execution duration to maxMinutes, including audit and packaging. Reserve time for final validation and packaging; stop new discovery early enough to finish within the maximum. Do not wait artificially or exceed the maximum to meet the minimum. If productive leads run out or platform limits intervene, finish honestly and report the reason. Time targets are instructions, not guaranteed platform timers. Report actual elapsed time only if reliably measurable. Use distinct query and iteration counts as flexible depth indicators, not hard quotas that conflict with the time budget; for a 20–45 minute investigation aim for at least 40 distinct queries and five iterations where feasible. Search in relevant local languages as well as English (for Commerzbank: Bulgarian, German, Polish, and Czech when relevant). Log actual queries, inspected sources and iterations.

Examples:
- `/ir agent Commerzbank | (Senior) Java Developer (flexhub) | Bulgaria` → 5–10 minutes.
- `/ir agent Commerzbank | (Senior) Java Developer (flexhub) | Bulgaria | 20 | 45` → 20–45 minutes.

## Purpose and boundaries

Collect as many **specific, publicly attributed questions, practical interview tasks and reported topics** with traceable source provenance for the requested company. Capture provenance, uncertainty, independence and frequency. Reproduce the successful EPAM research approach rather than making a speculative topic-based question bank.

Do not author answers, solutions, hypothetical questions or flashcards. Do not treat a vacancy's technology list as evidence that particular questions were asked. Research and subsequent flashcard preparation are separate workflows.

## Research sequence

1. **Target context.** Inspect the exact vacancy if provided or find a reliable matching vacancy when feasible. Record company, exact role, team, advertised location, responsibilities and technologies as **context only**.
2. **Broad discovery first.** Search company + exact role + interview experience/question/task terms. Search company variants, team/unit identifiers, translated role names and languages. Prioritize preferred location, then other locations in that country, Europe and elsewhere. This is an order of attention, not a geographic exclusion. Include relevant reports for related roles and other/unknown seniority, while preserving the *reported* role. Do not impose a fixed historical date range.
3. **Inspect sources, not snippets.** Inspect original or attributable interview accounts (e.g. Glassdoor, LeetCode, candidate blogs, forums, LinkedIn, GitHub, video reports). Follow references, identify original/mirrored reports, and log blocked, generic, unattributable and otherwise rejected sources. Prefer full pages; if only partial content or a snippet is accessible, retain concrete company-attributed content with explicit access limitations and unverified status.
4. **Extract evidence.** Admit concrete questions, specific comparisons and exercises explicitly attributed to the company, including secondary lists and preparation sites without primary interview evidence. Collect topic-only reports separately. Preserve the specific task requirements that are supplied, including inputs/outputs/constraints/code when available and legally reproducible. Do not reconstruct questions from broad topic mentions; do not invent missing task details. Distinguish exact wording, faithful paraphrases and NDA-modified/published adaptations, using precise source locators.
5. **Iterate broadly.** Work in documented batches; add new questions, identify further *independent* instances and search additional geographic, linguistic, role and source avenues. Use emerging technologies or topics for targeted follow-up **without narrowing general discovery**. No predefined technical category, category quota, fixed number of queries or fixed number of reports may filter out admissible evidence. Do not stop just because a numerical target has been reached.
6. **Deduplicate.** Merge substantively equivalent specific prompts, not all questions mentioning the same technology. Preserve each evidence record. One candidate's multi-round process counts once per specific question; mirrors/reposts count once; distinguish multiple interviews on one URL. Maintain stable IDs. Do not inflate independently countable occurrences based on uncertain identity.
7. **Validate separately.** Critically review company attribution, faithful wording, source/interview relationships, duplicate handling, dates (interview versus publication versus access), locations, type, countability and occurrence counts. Recompute statistics from the authoritative dataset; check JSON syntax, unique IDs, cross references and generated Markdown. Document corrections, ambiguous reports, access limits and unfinished leads.
8. **Release honestly.** Continue while useful leads can be investigated within available execution limits. If the search ends before demonstrated saturation, label the output a **bounded public-source release**, not exhaustive. Document what was actually searched and what remains unresolved. A self-review is not an independent external audit.

## Evidence admission rules

- Include direct and anonymous candidate reports, company-specific preparation sites, question banks, aggregated lists, secondary sources and social comments, even without independently verifiable candidate interviews. A source URL containing a concrete question/task explicitly associated with the company establishes provenance, not proof of an interview.
- Missing primary evidence affects confidence and verification status, not admission. Preserve lower-confidence records; distinguish inspected source content, direct reports, secondary attribution and unverified/partial access.
- Exclude generic questions without company attribution, agent-invented questions, reconstructed prompts from topic-only evidence and content with unresolvable company attribution.
- Preserve unknown metadata as null/unknown; do not infer location, date, identity or seniority. Preserve reported role.
- Count only distinct sufficiently supported interview processes as independent occurrences; secondary lists and unverified attributions do not inflate occurrenceCount. Zero occurrences is valid. Track supporting source count separately. Inspection does not authenticate candidate identity or prove an interview happened.

## Topic collection

Collect all explicitly mentioned interview topics, technologies, concepts and subtopics even when no concrete question is available. Preserve three distinct origins: direct interview reports, secondary interview attribution, and vacancy/company-material context only. Deduplicate equivalent topics without losing specificity or provenance. Record stable ID, topic name, original wording, explicit subtopics, source IDs/URLs, interview IDs when available, reported role/seniority/location/date, independent occurrence count, confidence, verification status, origin and context. Never invent questions from topics.

## Completion gate

Before release assess geographic, linguistic, role, organizational and platform coverage, uninspected leads, secondary lists, topic-only sources, follow-up searches, deduplication and provenance/count validation. Report remaining productive leads and bounded coverage if saturation is not established. Never claim exhaustive coverage merely because a time or query target was reached.

## Categorization

Discovery comes before categorization. Categories are optional descriptive metadata and **never admission filters**. If the original research JSON schema or downstream tooling expects `primaryCategory` and `tags`, derive them from discovered question content; allow previously unseen categories. Do not impose EPAM's eight categories or numerical targets on a different company. No question may be excluded or fabricated to fill category coverage.

## Stable research records and output contract

Preserve the EPAM research archive's five-file structure plus a separate topic dataset and its version-1.0 JSON field conventions for compatibility, using the supplied reference archive if available:

- `questions.json`: `schemaVersion`, `datasetId`, `generatedOn`, `questions`. Each question: stable `id`, `type` (`Question`/`Task`), `question`, optional `description`, optional derived `primaryCategory`/`tags`, `researchClassification`, `wording`, `originalWording` and status, `frequency` (`occurrenceCount`, independent `interviewIds`, unresolved possible occurrences), `provenance` (`sourceId`, `interviewId`, exact evidence locator, confidence, verification and wording status), review status and unresolved issues.
- `topics.json`: authoritative topic dataset with stable IDs, explicit subtopics, original wording, origin classification, source and interview references, confidence, verification and independent occurrence counts.
- `sources.json`: `schemaVersion`, `datasetId`, `researchMetadata`, `sources`, `interviews`. Track source URLs/titles/platform/authors, accessibility, dates and date precision, verified versus duplicate status, supported question IDs; interview-process IDs, reported role/seniority, country/city, independent countability and interview/publication dates. Derive summary statistics from these records. For absent category targets, use an empty target mapping rather than assuming EPAM category quotas.
- `catalog.md`: human-readable catalog generated from authoritative JSON; separate questions, tasks, directly reported topics, secondary-attributed topics and vacancy-only context, with evidence, *not answers*.
- `research-report.md`: scope, vacancy context, counts, geographic/seniority/date coverage, reported common questions, QA findings, limitations, saturation status and remaining leads. Include topic counts, origin/confidence breakdowns, language coverage, actual measurable duration, query/source/iteration counts.
- `research-log.md`: **actual** executed queries, batches, source-level decisions, new unique records, extra independent occurrences, excluded sources and outstanding research leads. Never invent a search or inspection.

Package these six UTF-8 files into `<company>-<position>-interview-research.zip`, using a filesystem-safe slug. Make sure the outputs are consistent and actually generated before claiming success. Do not copy EPAM-specific numbers, company classifications, IDs, web reference handles or source evidence into a new research dataset.

The original EPAM archive is a *reference example*, not a source of Commerzbank evidence. If a local reference is absent, rely on this contract and clearly disclose schema-level compatibility limitations rather than inventing unseen details.

## Handoff and separation of concerns

A research ZIP is **not** directly an importable Planerox Flashcards deck. Any translation, pedagogical ratings (priority/probability), answer generation, card tags/types or import conversion is a separate downstream step. Preserve all provenance and stable IDs across handoff.

## Example

`/ir Commerzbank | (Senior) Java Developer (flexhub) | Bulgaria`
