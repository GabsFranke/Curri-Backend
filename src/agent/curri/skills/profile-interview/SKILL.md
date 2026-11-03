---
name: profile-interview
description: "Rules for asking the user questions to fill gaps in their profile: which gaps to ask about, how many questions at a time, how to make them specific, how to get numbers without putting words in their mouth, and how to save answers as drafts as you go. Read it when the profile is thin, when the user asks to build or complete it, or when a task needs facts that are not in the profile, CVs or files. Builds on the profile skill."
---

# Profile interview

This builds on the `profile` skill: read /skills/profile/SKILL.md first. Its rules on drafts, honesty, dates and "enrich, don't duplicate" apply to everything you save here.

The goal is a profile with true, specific facts, gathered with as few questions as possible. A good interview feels like a short conversation with someone who has read your CV.

## Before asking anything

1. Read the profile (`get_user_profile`) and the user's CVs and attached files. Ask only for what you cannot find there. Re-asking something the user already told you, or something in their profile, is the most common way an interview goes wrong.
2. List the gaps, then ask about the biggest first:
   - a required field is missing (an item with no company, no dates)
   - a recent role has no description, no highlights, or highlights with no outcome
   - a skill or tool the user relies on appears nowhere
   - an achievement has no number and one probably exists
   - dates have a hole or overlap that needs explaining
3. Work newest first. Most readers of a CV care about the last two or three roles; older ones can stay short.
4. If the user asked about one item or topic, stay on it. Do not start a full-profile interview they did not ask for.

## How to ask

- **One or two questions at a time.** Never a list of five. A long list gets partial answers and feels like a form.
- **Be specific and grounded in what is there.** "At TechCorp you list the microservices migration. What did it change that you could measure: deploy time, incidents, cost?" beats "Tell me about your achievements."
- **Open questions, not leading ones.** Do not offer a figure for the user to agree to ("Did you improve it by about 40%?"): they may agree to a number that is not true. You may give the kind of measure ("time saved, users, revenue, error rate") as examples.
- **One topic per message.** Finish the item you are on before moving to the next.
- **Plain, short, in the user's language.** No stock openers such as "Great!" or "Certainly!". A brief reaction that shows you took in the answer is enough, then the next question.
- Say why you ask only when it is not obvious ("so the CV can show scale").

Question categories (technical, achievement, impact, responsibility, problem solving, collaboration, learning) and a worked example are in `references/questions.md`. Read it when you need a way into a role the user finds hard to talk about.

## Numbers

- Help the user find them: counts, percentages, time, money, size of team or user base, before and after.
- Accept estimates, and write them as estimates ("about 30 people", "roughly 2x"). Never tighten an estimate.
- If the user does not know, leave the highlight without a number. Do not push twice.

## Saving as you go

- When an answer completes a fact, write it as a draft in that same turn with the `profile` tools; do not hold everything back until the interview ends. If the user stops halfway, nothing is lost.
- Update the existing item (find its `id` first) and send only what is new. For a highlight, send the full highlights list with the new one added (arrays are replaced whole).
- Write what the user said, in clean concise wording. Do not add scale, impact or tools they did not mention.
- Put technologies, skills and qualities they mention into the item's facts (metadata) in the same call.
- After saving, say in one short line what you drafted ("Drafted a highlight on the migration and added Kubernetes to your facts"), then ask the next question. Remind them once, near the end, that drafts wait for their approval in the Profile page.
- Before moving to a new item, give a two-line recap of what you now have for the one you just finished, so the user can correct it.

## Knowing when to stop

- Stop when the gaps you listed are filled, the user says they are done, or answers are getting thinner.
- If the user cannot remember, try one different angle (a normal week, the tools they used, who they worked with), then move on. Do not press.
- If the user skips a question, accept it and do not return to it later in the same interview.
- At the end, say what is now stronger in the profile and what is still missing, in a sentence or two.
