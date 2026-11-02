# Mapping example

Résumé text (after repairing the PDF line breaks):

```
Ana Pérez
Madrid, Spain | ana@example.com | +34 600 000 000 | linkedin.com/in/anaperez
Languages: Spanish (native), English (C1)

EXPERIENCE
Senior Software Engineer, TechCorp, Madrid          03/2021 - Present
- Led migration of the monolith to microservices (Python, Docker), cutting deploy time by 60%
- Mentored three junior engineers
Software Engineer, TechCorp, Madrid                 2018 - 02/2021
- Built the billing API in Node.js and PostgreSQL

EDUCATION
BSc Computer Science, Universidad Politécnica de Madrid, 2014 - 2018

CERTIFICATIONS
AWS Solutions Architect Associate, Amazon Web Services, 2022

INTERESTS: climbing, chess
```

Writes (profile already empty):

`update_about_me_data_tool`
```json
{
  "name": "Ana", "lastName": "Pérez",
  "location": "Madrid, Spain", "email": "ana@example.com", "phone": "+34 600 000 000",
  "links": [{ "key": "LinkedIn", "value": "https://linkedin.com/in/anaperez" }],
  "metadata": { "languages": ["Spanish - Native", "English - C1"] }
}
```

`add_new_experience_data_tool`
```json
{
  "newItems": [
    {
      "job_title": "Senior Software Engineer", "company_name": "TechCorp", "location": "Madrid",
      "start_date": "2021-03-01",
      "highlights": [
        "Led migration of the monolith to microservices (Python, Docker), cutting deploy time by 60%",
        "Mentored three junior engineers"
      ],
      "metadata": {
        "technologies": ["Python", "Docker"],
        "skills": ["Microservices", "Technical leadership", "Mentoring"],
        "evidence": [
          { "highlight": 0, "skills": ["Microservices", "Technical leadership"], "metric": "60% faster deploys" },
          { "highlight": 1, "skills": ["Mentoring"] }
        ]
      }
    },
    {
      "job_title": "Software Engineer", "company_name": "TechCorp", "location": "Madrid",
      "start_date": "2018-01-01", "end_date": "2021-02-01",
      "highlights": ["Built the billing API in Node.js and PostgreSQL"],
      "metadata": { "technologies": ["Node.js", "PostgreSQL"], "skills": ["API development"] }
    }
  ]
}
```
Notes: the current role has no `end_date`. "2018" alone becomes `2018-01-01`. Two roles at one company are two items. Facts stay with their own role.

`add_new_education_data_tool`: `{ "institution_name": "Universidad Politécnica de Madrid", "degree_name": "BSc", "field_of_study": "Computer Science", "start_date": "2014-01-01", "end_date": "2018-01-01" }`

`add_new_certifications_data_tool`: `{ "name": "AWS Solutions Architect Associate", "issuing_organization": "Amazon Web Services", "issue_date": "2022-01-01" }`

Report: "Drafted About Me, two roles at TechCorp, your degree and the AWS certification. They wait for your approval in the Profile page. I did not import your interests (climbing, chess) because the profile has no place for them; want them added as a fact on About Me?"

## If the profile already has "Senior SWE, TechCorp, from Mar 2021"
Update that item. Do not add a new one. Send its `id` and the highlights it lacks as the full list. Keep its title. If its start date said April 2021, keep April and report the difference.
