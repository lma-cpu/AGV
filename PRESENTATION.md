# HarborFlow — Presenter's Guide (for teammates)

This is a script for the demo plus the questions professors usually ask. You do NOT
need to memorize code. If you can tell the story below and answer the Q&A in plain
words, you'll do well. When a question is clearly about implementation details, see
"How to handle a question you can't answer" at the end.

---

## Part 1 — The 3-minute mental model (read this first)

HarborFlow is a **working model of a container port** that runs in your browser.

- A port has **quay cranes** on the water side (unloading ships) and **storage blocks**
  deeper in the yard. Between them, **AGVs** — small driverless carts — carry containers.
- HarborFlow simulates that whole operation: carts drive on a **one-way road network**,
  get **battery low and go charge**, and are **rescued by a crane** if they die on the road.
- The simulation is always running in the background and pushes live updates to the
  dashboard, so you watch it happen in real time (2D top-down and 3D view).
- On top of the simulation there are three "labs":
  1. **Pathfinding lab** — pick two points and watch the computer compute a route,
     comparing two classic algorithms (A\* and Dijkstra).
  2. **What-if planner** — "what happens if we add 6 more carts?" Run it, and the app
     simulates it quickly and tells you the result (throughput, delays, costs).
  3. **AI assistant** — a chat box. You can type the same what-if questions in plain
     English ("simulate adding 6 more AGVs") and it answers using real data, not guesses.

The three ingredients that make it a "system" rather than a drawing:
- **Python backend** — does the math and runs the simulation (FastAPI, a popular web
  framework).
- **Web dashboard** — the part you see (React + a 3D graphics library called Three.js).
- **Live connection between them** — WebSocket, so the screen updates 10×/second
  without refreshing.

---

## Part 2 — The demo script (~6 minutes)

Follow this order. Each step says what to click and what to say.

**0. Setup (do this before the presentation starts)**
- Backend running, frontend open, and the chat assistant connected.
- Tip: pre-open the What-if planner with one scenario already run, so you don't stall.

**1. Opening (30s) — "What are we looking at?"**
> "This is HarborFlow, a live model of a container port. The colored dots are
> autonomous carts carrying containers between the cranes on the left and the
> storage yard on the right. Everything you see is running live right now."

Click around the yard. Zoom in on a moving cart and point at it.

**2. The live dashboard (1 min) — "Why is this interesting?"**
> "The dashboard shows KPIs — key numbers: how many moves per hour, how long
> containers wait, how much the fleet costs to run. Watch the number change as
> carts move. If a cart gets stuck or its battery dies, an alert appears here."

Click the Operations/Reports tab briefly. Mention battery charging ("a cart heads to
a charging station automatically when low").

**3. Pathfinding lab (1 min) — "Computer science, visual"**
> "The next tab is a routing lab. We pick two points and the computer finds the best
> route. We can compare two classic algorithms side by side — Dijkstra, the
> well-known shortest-path algorithm, and A\*, which is Dijkstra with a 'guess' that
> makes it faster. For a school project, this is the cleanest piece of computer
> science to talk about."

Trigger a path search and point at the steps animation.

**4. What-if planner (1.5 min) — "Predicting before you buy"**
> "This is the part I like best. Instead of guessing, we ask: what if we added more
> carts? Or doubled the number of containers? You press run, and the app simulates a
> full day of port operations in about a second. Then we can compare scenarios side
> by side — same starting conditions, one change at a time — and even export the
> numbers to a spreadsheet."

Run or show the pre-computed comparison, point at the rows. If they ask about the
"Assignment" setting in a scenario: it's the dispatch policy — how the system decides
which cart takes which job (first idle, nearest, highest battery, round-robin, or a
Prolog rule engine that can explain its own decisions).

**5. AI assistant (1 min) — "Talking to the system"**
> "Finally, the assistant. I can type a question in plain English: 'simulate adding 6
> more AGVs'. The assistant runs the same what-if engine and answers with real
> numbers. When you ask about the current fleet, it reads the live state — it isn't
> making things up. If the AI provider is unreachable, it still works through a
> built-in fallback parser."

Type it live and read the reply.

**6. Closing (30s)**
> "To summarize: a live simulation, a routing lab, a what-if planner, and a chat
> assistant, all working together. Happy to take questions."

---

## Part 3 — Professor Q&A (the ones that always come up)

Answer out loud the **plain answer** first. If they push deeper, use the **detail**
line. If they push past that, see Part 4.

**1. "What is this project?"**
Plain: "A model of a container port with autonomous carts. You watch it run live,
test 'what-if' changes, and chat with an assistant that answers with real data."
Detail: "Simulation engine in Python, browser dashboard in React/Three.js, connected
by a WebSocket so state updates in real time."

**2. "Why this tech stack?"**
Plain: "Python is the fastest language to write a simulation in, and FastAPI is a
small, modern web framework. React is the standard for interactive dashboards.
Three.js gives the 3D view without writing low-level graphics code."
Detail: "The backend is async — it can serve many dashboard clients while the
simulation runs. The frontend was built with Vite, a fast build tool."

**3. "How do the carts avoid crashing into each other?"**
Plain: "Before a cart enters a section of road, it books it — like reserving a table.
Another cart can't enter until the first one leaves. That's called space-time
reservation."
Detail: "The graph is one-way, so there are no head-on collisions; reservations make
overtaking/merging safe, and a penalty term in the route cost keeps carts from
clustering on the same lane."

**4. "What's the difference between A\* and Dijkstra?"**
Plain: "Both find the shortest path. Dijkstra explores evenly in all directions,
which is slower. A\* does the same but uses a smart guess about how far the goal is,
so it explores less and finishes faster. Both give the same correct answer here."
Detail: "The guess (heuristic) is straight-line distance, and since it never
overestimates, A\* stays optimal — a provable property in algorithm theory."

**5. "How do you know the simulation is fair when comparing scenarios?"**
Plain: "We run every scenario with the same starting conditions and the same random
'weather', so the only difference is the change you made. Otherwise comparing would
be meaningless."
Detail: "The simulation is deterministic — a seeded random-number generator and an
injected clock — and we run each scenario multiple times across seeds to capture
variance."

**6. "How does the AI assistant work?"**
Plain: "The chat box decides whether your message is a planner question. If it is, it
runs the actual simulation engine and answers with real results. If it's a normal
conversation, it uses an external AI service. Either way the answers about the fleet
come from the live simulation, not from guessing."
Detail: "The assistant exposes 'tools' to the model — functions that read KPIs, fleet
status, alerts, and run what-if scenarios against the planner. The model can call
them; if the AI service is offline it falls back to a rule-based parser, so the
planner features always work."

**7. "Where is the data stored?"**
Plain: "Scenarios you save go into a small database file on the backend; recorded
simulations are compressed and replayed in the dashboard."
Detail: "SQLite via the stdlib, gzip'd JSON replay recordings, and CSV export for
reports."

**8. "Why did you use Prolog?"** (if asked about the logic component)
Plain: "Dispatch is a rule-based problem — which cart is eligible to take which job.
Encoding those rules in Prolog makes them readable and lets the system show its
reasoning for every assignment."
Detail: "When the policy is set to Prolog, the simulation ships the live state (battery,
position, pending tasks, distances) to a SWI-Prolog knowledge base every dispatch
round. The KB picks the nearest eligible cart and returns a rule chain — e.g. AGV-03
was eligible (idle, above the battery floor) and closest to the pickup. A status
endpoint exposes that chain so the app can explain any assignment. If SWI-Prolog isn't
installed it degrades gracefully to a built-in policy."
Demo: "If they want to SEE it: run `python backend/prolog_demo.py` — it walks through
the knowledge base, the exact facts the sim injects, the single `swipl` call, and
Prolog's own reasoning (closest-AGV picks, low-battery rejections, no double-booking)."

**9. "What's the hardest part you faced?"**
Pick one and say it confidently:
- "Making the simulation deterministic, so results are repeatable."
- "The reservation system — making sure carts don't collide without deadlocking."
- "Giving the AI access to the simulation safely — letting it run what-if scenarios
  but never letting it change the real running fleet."

**10. "What would you do next / limitations?"**
Say any two:
- "More realistic crane scheduling and handover times."
- "Multi-day simulations with different traffic patterns."
- "Trustworthy AI answers — surface variance across runs so it quotes a range, not a
  single number."
- "Better maps — real terminal layouts instead of the built-in one."

---

## Part 4 — How to handle a question you can't answer

This is normal, even for experienced presenters. Do this:

1. **Repeat the question** in your own words — it buys thinking time and confirms you
   understood.
2. **Answer the closest thing you know**, then redirect to the demo:
   > "I don't want to guess on the exact detail, but I can show you the part of the
   > system it lives in — [click to the dashboard / planner / lab]. The codebase
   > teammate (Name) can go deeper."
3. **Be honest but not empty:** "I implemented the X feature, and that detail is in
   the routing module — let me show you where it sits." Never bluff; professors
   usually follow up.

Suggested division of labor if you're 2-3 people:
- Person A: Parts 1–2 of the demo (overview + dashboard + pathfinding).
- Person B: What-if planner + AI assistant.
- Person C: field the technical Q&A / keep an eye on the terminal if something breaks.

---

## Quick facts to have ready (print this last page)

- **Project name:** HarborFlow — AGV Fleet Management System.
- **One-liner:** "A live model of a container port where autonomous carts move
  containers, with a what-if planner and a chat assistant."
- **Stack:** Python + FastAPI (backend), SWI-Prolog (dispatch rules), React + Three.js
  (frontend), WebSocket (live updates), SQLite (storage).
- **Main features:** live fleet simulation, A\*/Dijkstra pathfinding lab, what-if
  scenario planner (sweep, compare, replay, CSV export), Prolog dispatch engine (with
  an explainable rule chain per assignment), AI chat assistant, optional login.
- **Key numbers the professor may ask about:** dashboard shows moves/hour,
  container delay time, cart utilization, downtime, and cost per move.
- **The three things to never forget:** it's LIVE (real-time), it's FAIR
  (same conditions per scenario), and the AI is GROUNDED (answers use real data).
