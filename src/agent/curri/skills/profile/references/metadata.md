# Metadata (facts) shape and examples

Metadata is an object on an item. It is not printed on the CV. It feeds search and tailoring, so specific entries help later matching.

## Known keys
- `technologies`: string array. Languages, frameworks, databases, platforms, tools. Specific names: "PostgreSQL" not "database", "AWS Lambda" not "cloud".
- `skills`: string array. What the person did or is good at: "Team leadership", "System design", "Mentoring".
- `evidence`: list of `{ "highlight": <0-based index>, "skills": ["..."], "metric": "<optional>" }`. One entry per highlight that shows skills or proves a number. `metric` is the number the highlight proves, short ("40% faster deploys"), and only present when the highlight contains a number. Entries pointing past the item's highlights are dropped with a note in the tool result.
- Any other key is allowed: `languages`, `experience_level`, `team_size`, `gpa`, `qualities`. Keep its value a single value or a flat list, such as `"languages": ["English (C2)"]`. The tools accept nested objects, but the profile page shows them read-only.
- About Me also takes `details`: a short list of `{ key, value }` such as `{ "key": "Work authorization", "value": "EU citizen" }`. It is stored as plain keys; sending `{ "Notice period": "30 days" }` as a plain key is equivalent.

## Rules that the tools enforce or assume
- One key, one value. Several values go in an array. Never send the same key twice.
- `skills` and `technologies` lose case-insensitive repeats on save.
- Update tools and `bulk_add` / `bulk_update` merge into existing metadata; omitted keys stay. Evidence from the bulk tools merges by highlight index (a new entry for index 2 replaces the old index 2 and keeps the others).
- When an update replaces `highlights` and sends no evidence, the stored evidence follows each highlight's text to its new position; entries whose text is gone are dropped. If you rewrote a highlight, send fresh evidence for it.
- Only `bulk_remove_*_metadata_tool` deletes keys. Pass `metadataKeys: ["key1", "key2"]` (item tools) or the About Me equivalent.

## Where facts come from
Take them from the item's own description and highlights, or from what the user told you. Do not move facts between items: a technology used at one job does not belong on another.

Include:
- every technology, framework, tool and method named (CI/CD, TDD, REST, microservices)
- the base technology of a framework (Next.js: React; NestJS, Express: Node.js; Django: Python; Spring Boot: Java; Laravel: PHP; Rails: Ruby; ASP.NET: C#)
- skills the work shows, technical and soft
- qualities the text states ("quick learner") or shows ("adapted to the new framework in two weeks": quick learner, adaptable)
- metrics: team size, scale, percentages, as plain keys (`team_size: 5`) or as `evidence.metric`

Leave out: names, titles, companies, dates, locations, contact details, degree and school names (they are fields already), and the description text itself.

## Example
Experience item with highlights:
0. "Led migration of 12 services to Kubernetes, cutting deploy time 60%"
1. "Mentored three junior engineers"

Metadata:
```json
{
  "technologies": ["Kubernetes", "Docker", "Python", "FastAPI"],
  "skills": ["Technical leadership", "DevOps", "Mentoring"],
  "team_size": 3,
  "evidence": [
    { "highlight": 0, "skills": ["Kubernetes", "Technical leadership"], "metric": "60% faster deploys" },
    { "highlight": 1, "skills": ["Mentoring"] }
  ]
}
```
The example assumes the item names Python and FastAPI.
