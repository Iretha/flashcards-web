# Interview Research skill

Reusable inclusive research of company-associated interview questions, tasks and topics, adapted from the EPAM Senior Java research workflow. No answers or flashcards are generated.

## Invocation

```text
/ir Commerzbank | (Senior) Java Developer (flexhub) | Bulgaria
/ir EPAM | Senior Java Developer | Bulgaria
/ir cowork Commerzbank | (Senior) Java Developer (flexhub) | Bulgaria
/ir cowork Commerzbank | (Senior) Java Developer (flexhub) | Bulgaria | 20 | 45
```

`/ir` is an **agent-level alias**, as with `/ji` in the neighboring skill; it is not an automatically registered slash command. Attach a vacancy URL in the message when available.

`/ir cowork` generates a complete English prompt without running research. Optional positional minimum and maximum minutes default independently to 5 and 10; positive integers, minimum <= maximum. The maximum includes audit and packaging. These are agent instructions, not guaranteed platform timers.

## Output

A research ZIP with exactly six files: `questions.json`, `topics.json`, `sources.json`, `catalog.md`, `research-report.md` and `research-log.md`.

It records directly reported and indirectly attributed questions, topics and vacancy context, source/interview links, independent occurrence counts and limits of the search. It is not a Planerox import file. Import preparation and answer writing happen separately.

## Methodology

See [SKILL.md](SKILL.md). The skill avoids fixed topic lists and category quotas, prioritizes Bulgaria without excluding other regions or seniorities, and does not claim research saturation without evidence.

## Reference

The original EPAM research archive was used to recover structure and QA rules when authoring this skill. It is not embedded here, to avoid duplicating hundreds of sourced questions as part of the operational skill or treating them as evidence for a different employer.
