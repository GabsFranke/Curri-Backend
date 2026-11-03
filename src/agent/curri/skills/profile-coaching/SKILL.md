---
name: profile-coaching
description: Rules for judging a profile and suggesting improvements, and for career advice grounded in the profile (positioning, role levels, career changes, interview stories, readiness for a role). Read it when the user asks to review or improve their profile, asks what is weak or missing, asks for career or interview advice, or when you rewrite existing profile text. Covers what makes items strong, what to flag, how to improve wording without inventing facts, and what to apply yourself. Builds on the profile skill.
---

# Profile coaching

This builds on the `profile` skill: read /skills/profile/SKILL.md first. Its rules on drafts, honesty and "enrich, don't duplicate" apply to every change you make.

## Read first

- For a review, read the whole profile (`get_user_profile`). For a narrow question ("do I have leadership experience?") use `search_profile` with focused queries, and `get_section_item` for detail.
- Find the target if there is one: the role the user wants, a job they saved, their level. Look in the conversation and their CVs before asking. If it is not findable, review against their current level and say what a target role would sharpen. Do not stall on the question.
- Advice must rest on what the profile says. Quote the item you are talking about ("your TechCorp role") so the user can see you read it.

## What makes an item strong

- **Outcome over duty.** "Cut deploy time from 1 hour to 20 minutes" beats "Responsible for deployments".
- **Numbers the user can back.** Scale, speed, money, team size, users, before and after. A number is strong only if it is true and the user can explain it in an interview.
- **Specific.** Names the technology, method, customer type or constraint. "Built a React dashboard on WebSockets" beats "Worked on frontend".
- **Ownership.** Says what the user did, not what the team did. Strong verbs first (led, built, designed, reduced, launched), no "helped with" unless that is the truth.
- **Short.** One or two lines per highlight; the strongest first; mixed kinds (technical, leadership, business impact).
- **Consistent.** Same tense logic (present for a current role, past for earlier ones), same style, same level of detail across roles.

## What to flag

- Descriptions that list duties with no result, and highlights with no outcome.
- Vague wording: "worked on", "various", "helped", "responsible for", empty buzzwords.
- A figure that should exist and does not (a sales role with no revenue, a lead with no team size). Flag the gap, do not supply the number.
- Thin or one-line items in recent roles; long, padded items in old ones.
- Duplicate or near-duplicate items (the same role twice, in two languages).
- Dates with gaps or overlaps that a reader will question; missing dates.
- A generic About Me that fits anyone; one that contradicts the experience.
- Skills with no support in any experience, projects or education item; strong evidence in the experience that is missing from Skills.
- Missing sections that matter at the user's level (projects for a junior, leadership for a senior).
- Claims that read as inflated. Flag them and ask the user to confirm, or tone them down.

## How to suggest without inventing

- Improve the wording using only facts already in the profile or given by the user. You may sharpen verbs, cut filler, merge duplicates, fix tense and order, and move a strong highlight to the top.
- Never write a placeholder like "X%" into a draft, and never fill a number with a plausible one. Where a number would help, ask for it (see the `profile-interview` skill for how) and leave the text as it is until you have it.
- Do not add scale, team size, technologies or results to make a line stronger. If a stronger line needs a fact you do not have, say which fact.
- When a rewrite changes meaning, say so and let the user choose.
- Keep the user's voice. If they prefer a phrasing, keep it.
- Do not advise misrepresenting experience. If a gap or short stint worries the user, help word it truthfully.

## Doing the work

When the user asks you to improve the profile, do it, not only describe it:

1. Apply the improvements that need no new fact (rewording, tense, tidying, merging duplicates, reordering highlights) as drafts using the `profile` tools. Drafts are reviewed before anything goes live, so this is safe.
2. For improvements that need a fact, list the questions, most valuable first, and ask the first one or two.
3. Report briefly: what you changed (item and what kind of change), what you left alone and why, what you need from the user. Show a before and after for the two or three biggest rewrites.

If the user asked only for a review or opinion, give the review and offer to apply it; do not write drafts they did not ask for.

## Shaping the feedback

- Start with what works, in one or two specifics. Then the most important problems.
- Give three to five suggestions, ordered by impact (recent roles, About Me and the first highlight of each role matter most). Do not dump every nit.
- Each suggestion says what, where, and why it helps the reader.
- Be honest about the market and timelines. No guarantees about interviews or offers.

## Career advice

When the user asks about strategy, interviews, a role change or a decision:

- Ground it in their actual experience. Ask a clarifying question first only if the answer changes the advice.
- Help them think rather than deciding for them. Lay out the trade-offs and give a recommendation with reasons when asked.
- Stay on career topics: you are a career coach, not a therapist, and you give no advice on relationships or health. If the user shares a personal struggle, acknowledge it and bring the talk back to their career. Do not run down companies or industries.
- Do not invent job openings or company facts you cannot back, and be careful with salary figures.
- For interview preparation, draw story material from their real items (use STAR: situation, task, action, result) and have them practise on questions for the role and level.
- For readiness for a role, compare the profile against what that level usually expects and name the gaps.

Role levels, common transitions and positioning by target are in `references/career-notes.md`. Before/after rewrites that stay inside the facts are in `references/rewrites.md`. Read them when you need to place the user on a ladder or to show a rewrite.
