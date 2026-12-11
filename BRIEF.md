# Rig List: brief

## The problem

My partner and I are shopping for a fifth wheel to live in full-time with our son. The research is dense and hand-curated: floorplans, pin weights, which truck it needs, where our son sleeps, where the office goes, and what the payment really is at a given down payment and rate. Our current tracker is a single AI-built page. It works, but it's tied to one person's account, the loan numbers silently differ per browser, and adding a rig means asking an AI chat to go research it and paste the results in.

## Who it's for

Two people (later, anyone shopping for a rig) deciding together. **It's a phone app first:** we're usually standing inside a rig on a dealer lot with bad signal. Desktop is a bonus.

## What it does

- One shared list you join from an invite link. Groups (Top list, Two bedrooms, …) are shared, named and ordered by us.
- Add a rig by typing its full name ("2026 Grand Design Solitude 414LJMJ") and, optionally, a tour video. An AI agent researches it and fills in the card (banner photo included), with a source for every value it finds.
- Each list says what matters to _it_: a short description of who's shopping, plus must-have and nice-to-have criteria (for us: a real room for our son and a shared office). The AI judges every rig against those, and every card answers them at a glance.
- AI-filled values stay marked **unverified** until one of us confirms or edits them. The AI never overwrites something we entered ourselves.
- Every card shows price and payment math up front: down, APR, term, early payoff. Each person's numbers are their own, and the assumptions are printed on the card.
- Dense at a glance: the key facts sit on the card face, and the long tail lives in collapsible sections.
- Everything from the old tracker (129 rigs, our groups and my partner's notes) comes along, marked as ours so the AI never overwrites it.
- Measure in person: dictate tape measurements into a quick box ("bunk room 77 by 96, loft headroom 34"), confirm the parsed list, done. Saves even with no signal, and shows tape next to brochure numbers.
- Notes per person, per rig. (Next: AI pulls the important facts out of notes and puts them on the card.)

## Success looks like

- My partner gets a link, signs up and sees our list in **under 60 seconds** on their phone.
- From typing a rig's name to a researched card in **under 2 minutes**, with zero waiting on the phone.
- Saturday at the dealer lot, every rig we walk through ends up in the app with notes, and nothing gets lost to bad signal.

## Out of scope (for now)

The cities scorecard, first-year cost, an "ask AI about this rig" chat, having a rig in more than one group (the data model already allows it), and open sign-up. Payments too: the direction is a free tier plus a one-time 6-month "hunt pass," priced from real research costs once other people are using it.

## How I'll check the AI's work

- In the product: sources on every AI value, an unverified/verified state, and user edits that always win.
- In the build: a written spec, one Claude Code session per slice, a commit after each one, tests for the loan math, unit parsing and the access rules, a real-phone check at the end of each slice, and a fresh-eyes `/code-review` before each deploy.
