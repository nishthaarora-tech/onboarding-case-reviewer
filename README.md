# Onboarding Case Reviewer

Several AI agents check a bank onboarding case and work together to recommend **Approve**,
**Reject** or **Refer for manual review**. Fixed rules check that advice. Then a person decides,
or the system acts alone where that is allowed.

It uses **synthetic data** and **mock AI** only. No key or account is needed.

## Contents

- [Setup](#setup)
- [Troubleshooting](#troubleshooting)
- [Sample cases](#sample-cases)
- [Architecture](#architecture)
- [Agent responsibilities](#agent-responsibilities)
- [Workflow and orchestration](#workflow-and-orchestration)
- [Approaches and design decisions](#approaches-and-design-decisions)
- [Completed functionality](#completed-functionality)
- [Assumptions](#assumptions)
- [Known limitations](#known-limitations)
- [Security considerations](#security-considerations)
- [Taking it to production](#taking-it-to-production)
- [Increasing autonomy safely](#increasing-autonomy-safely)
- [Future improvements](#future-improvements)
- [AI disclosure](#ai-disclosure)

## Setup

You need Node 26 or newer.

```sh
npm install
npm run dev          # then open http://127.0.0.1:5173
```

The database and sample cases are created the first time it starts. Other commands:

```sh
npm test             # automated tests
npm run typecheck    # strict type checks
npm run build        # build the page
npm run check-cases  # run every sample in both modes, expected vs actual
npm run seed         # add the sample cases without starting the app
```

- To try an upload, use `examples/upload-case.json`.
- No `.env` file is needed. To change a setting, copy `.env.example` to `.env`.
- To start again from nothing, stop the app and delete the `data` folder.

## Troubleshooting

| Message | Cause | What to do |
|---|---|---|
| "The database … was made by a different version of the app" | The database layout has changed since the file was created | Stop the app, delete the `data` folder and start again. Saved reviews and uploads are lost; the sample cases come back |
| "Found another Vite dev process for this project", or a port is "already in use" | An older copy of the app is still running | Press Ctrl+C in the terminal where it runs. If you cannot find it, use the process number (PID) from the Vite message: `kill <PID>` |

## Sample cases

The files are in `server/samples`. Each case has at most one kind of problem, so it tests one
thing. The customer names do not hint at the answer, and the case name and expected result are
never given to an agent.

| Case | Expected result | In exception-only mode | Why |
|---|---|---|---|
| Clean customer | Approve | Approved automatically | Everything is present, matches and is low risk |
| Missing document | Refer | Goes to a person | No proof of address |
| Expired document | Refer | Goes to a person | The identity document has expired |
| Identity mismatch | Reject | Goes to a person | Date of birth and ID number both differ from the document |
| Political exposure | Refer | Goes to a person | The customer is politically exposed |
| Sanctions hit | Refer | Goes to a person | The customer matches a sanctions list |
| Simulated agent failure | Refer | Goes to a person | A clean case, but the Risk agent always fails |

## Architecture

```mermaid
flowchart LR
  Page["React page"] -->|JSON| API["Express API"]
  API --> Orchestrator
  Orchestrator --> Agents["Four agents"]
  Agents --> Provider["AiProvider interface"]
  Provider --> Mock["Mock AI"]
  Orchestrator --> Rules["Fixed rules"]
  Orchestrator --> DB[("SQLite")]
```

| Folder | What is in it |
|---|---|
| `shared` | Types and checks used by both sides: the case, agent outputs, reviews and API messages |
| `server/src/agents` | The four agents, how one attempt runs, and the confidence calculation |
| `server/src/ai` | The `AiProvider` interface, the mock AI, and the wrapper that simulates failures |
| `server/src/workflow` | The orchestrator, its states, the fixed rules and the review storage |
| `server/src/db` | The database schema (`schema.sql`) and case storage |
| `client` | The React page. It has no business rules of its own |

## Agent responsibilities

| Agent | Goal | Input | Output |
|---|---|---|---|
| Completeness | Find required information or documents that are missing or out of date | Everything except the risk indicators, plus the review date | Findings, missing documents, expired documents |
| Identity | Check that the name, date of birth, ID number and address agree with the documents | Customer, identity, address, documents | Findings, and match, mismatch or not checked for each detail |
| Risk | Judge sanctions, political exposure, bad press, country and income risks | Employment and risk indicators | Findings and a risk level |
| Recommendation | Weigh the three findings and recommend an outcome, with reasons | The three results above, not the case itself | Outcome and reasons |

Every agent works in the same way (`server/src/agents/agent.ts`):

1. Its input is checked.
2. Its confidence is calculated from the evidence.
3. The AI is asked.
4. The answer is checked. It is refused if a part is missing, or if it cites evidence that is
   not in the case.

**Confidence** is the share of the evidence an agent needs that is really there, with important
evidence counting more. The page shows how each score was reached.

## Workflow and orchestration

```mermaid
flowchart TD
  Start([Case selected or uploaded]) --> Analysing
  subgraph Analysing["Analysing: three agents in parallel"]
    C[Completeness]
    I[Identity]
    R[Risk]
  end
  Analysing -->|All three answered| Rec["Recommending: Recommendation agent"]
  Analysing -->|One still fails after its attempts| Rules
  Rec -->|Answered or failed| Rules["Checking rules: can only make the outcome stricter"]
  Rules -->|Exception-only mode and still Approve| Auto["The system approves"]
  Rules -->|Everything else| Human["Awaiting human: a person decides"]
  Auto --> Action["Simulated action"]
  Human --> Action
  Action --> Done([Completed])
```

The supervisor is plain code (`server/src/workflow/orchestrator.ts`). Agents cannot call each
other, change the state or carry out an action.

**States.** `received`, `analysing`, `recommending`, `checking_rules`, `awaiting_human` and
`completed`. A review can only move forward.

**When it stops.** An agent gets up to 3 attempts of 30 seconds each, and the automatic part of
a review gets 2 minutes. These limits are settings. After that a person takes over.

**Fixed rules.** Any one of these sends the case to a person, whatever the AI says:

- a sanctions hit
- a name, date of birth or ID number that differs from the documents
- political exposure
- missing information or documents, or a document that does not show the needed details
- an expired document, or an identity document with no expiry date
- a risk screening that was not done
- bad press, high country risk, or an address that differs from the documents
- an earlier rejection by a person
- an agent that failed
- confidence below 0.8

A rule turns Approve into Refer. It never turns Reject into Refer, because that would be more
lenient.

**Two modes**

| Mode | Approve after the rules | Refer or Reject |
|---|---|---|
| Human approval required | A person decides | A person decides |
| Human review only on exception | The system approves | A person decides |

A reviewer who decides differently from the recommendation must give a reason, which is saved in
the audit log. "Refer" is not a decision, so deciding a referred case always needs a reason.

## Approaches and design decisions

| Area | Approach used | Alternatives | Why this one | Trade-off |
|---|---|---|---|---|
| Orchestration | Our own TypeScript supervisor with six fixed states and only forward moves. It is plain code, not AI. | LangGraph or another framework; letting an AI decide the next step | Every move is easy to read, test and explain | We maintain it ourselves |
| Agent flow | Completeness, Identity and Risk run in parallel. Then the Recommendation agent gets their three checked results, not the case itself. Each agent gets only the data it needs. | One large agent; running one after another | The three checks do not depend on each other, and small jobs are easier to test | More hand-offs to define |
| Mock vs real AI | Mock AI only. It follows set steps, so the same case always gets the same answer. Agents reach it through one small `AiProvider` interface. | A real LLM | Anyone can run the project free, without a key, and tests are repeatable | It does not show how a real model behaves |
| Fixed safety rules | Ten rules check the case and the review's own history. They never rely on what the AI said about the case, so they work even if it misses something. A rule can only make the outcome stricter. The database repeats the most important ones. | Put the rules in the AI's instructions; check only in app code | An AI can ignore an instruction, but not these rules | Some rules live in two places |
| Failure handling | Each agent has a time limit and up to 3 attempts, and the whole review has a time limit. After that the case goes to a person, with the findings that did work. A review interrupted by a restart also goes to a person. | Retry for ever; fail the whole review | It always ends, and no case is lost | A short outage can send good cases to people |
| Autonomy modes | **Human approval:** a person decides every case. **Exception only:** the system approves only if approval is still the outcome after all the rules. It never rejects. | Full autonomy; a separate limit for every risk type | Wrongly refusing a customer is serious, so a person always does it | Clear rejections still need a person |
| Recommendations vs actions | Three separate tables: recommendation, decision, action. An action needs a saved decision and must match it. A case has at most one open account, and rejecting the case later closes it. Actions are simulated. | One table with a status column | Advice can never be mistaken for something that was done | More tables to join |
| Typed outputs | Zod checks every agent's input and output while the app runs. An answer is refused if a part is missing, or if it cites evidence that is not in the case. | TypeScript types only; free text | TypeScript cannot check real data while the app runs | A good answer in the wrong shape is refused too |
| Database | SQLite, built into Node. Case details are stored as one JSON document. The review history has its own tables. | PostgreSQL; a table for every part of a case | Nothing extra to install, and a case is always read as a whole | Searching inside a case is harder, and only one process can write at a time |
| Audit log | Every step is saved: state changes, each agent attempt, rules, decisions with reasons, and actions. The database blocks changing, removing or replacing audit rows, decisions and actions. | A log file | It is stored with the data it describes | Someone with access to the file could still remove the protection |
| Confidence | Calculated by our code, never by the AI: the share of needed evidence that is really there, with important evidence counting more. The recommendation takes the lowest of its three inputs. | Ask the AI how sure it is | The AI cannot talk its way past the limit | It measures how complete the evidence is, not the chance of being right |
| Testing | Vitest, with the real workflow, API and page on an in-memory SQLite. Tests try to break each rule, including with an AI that approves everything. | Fake the database and the workflow | The real rules are tested, and it is still fast | The page runs in a simulated browser, so the layout is only checked by hand |

## Completed functionality

- Select one of seven sample cases, or upload a case as JSON
- Four agents with typed hand-offs, run by a supervisor
- Live view of each agent: status, attempts, errors, findings, evidence and confidence
- Final recommendation with the AI's answer, the reasons and the rules that applied
- Limited retries, time limits, and recovery after a restart
- Both autonomy modes, and a decision form for reviewers
- Simulated actions, kept separate from recommendations
- Full audit log for each review
- Automated tests for the workflow, API and page, including an AI that approves everything and an AI that tampers with evidence

## Assumptions

- Cases are for individual customers. Company details appear only as the customer's employer.
- Screening results, such as sanctions, arrive with the case. The app does not do the screening.
- Document details arrive already read. The app does not open images or PDFs.
- All three documents are always required: identity, address and income.
- An identity document must show an expiry date. Bills and payslips do not expire.
- Letter case, punctuation and accents on Latin letters do not make two names different.
- A finished case can be reviewed again, so that both modes can be tried on it.

## Known limitations

- The mock AI follows set steps. It shows the workflow, not how well a real model would judge.
- There is no login. The reviewer types a name, which is not verified.
- An old proof of address is not refused for its age.
- Name matching is strict. A nickname or a different word order goes to a person.
- An earlier rejection counts only for the same case. If a rejected customer is uploaded again as a
  new case, the app does not recognise them.
- One server must be used per database file, and all agents run inside that server.
- If the database layout changes, the old file must be deleted. There are no migrations.

## Security considerations

**In place**

- Only synthetic data: ID numbers must start with `FAKE-` and emails must end with `@example.com`
- The server accepts connections only from the same computer
- Every upload, API message and AI answer is checked, and requests are limited to 100 KB
- An AI answer is only data. It cannot call code, change a state or trigger an action
- Each agent gets only the parts of the case it needs
- SQL values are always passed separately from the SQL text
- Error messages to the page do not include file paths or stack traces
- `.env` and database files are ignored by git

**Missing, and needed before real use**

- Login, reviewer roles, and approval by a second person for risky cases
- Encryption of stored data, and rules for how long to keep it
- An audit log that even an administrator cannot change
- Rate limits, monitoring and a review of outside packages

## Taking it to production

1. **People:** add company login, reviewer roles and two-person approval for sanctions cases.
2. **Data:** move to PostgreSQL with migrations, encryption, backups and retention rules.
3. **Work queue:** run agents in separate workers with a durable queue, so many reviews can run at
   once and survive a crash without starting again.
4. **Real sources:** connect identity checks, sanctions screening and document reading.
5. **Real AI:** add a provider behind `AiProvider`, record the model and prompt version for each
   answer, and compare it with past human decisions before using it.
6. **Real actions:** send each action through a service that is safe to call twice.
7. **Watching it:** track failure rates, time taken, how often people disagree with the AI, and
   sudden changes. Send audit entries to storage that cannot be rewritten.

## Increasing autonomy safely

Autonomy should grow in small steps, each one earned with evidence and easy to undo.

1. **Shadow:** a person decides everything, and the AI's advice is only recorded and compared.
2. **Human approval:** people see the advice and decide. *(Built)*
3. **Exception only:** clean, confident approvals are automatic. *(Built)*
4. **Checked automation:** people check a random sample of automatic approvals. If mistakes pass
   an agreed limit, the system goes back to step 2 by itself.
5. **Wider limits:** allow more kinds of low-risk case, one at a time, after each has a good record.

Some things should stay with people at every step: sanctions, political exposure, serious
identity mismatches and rejections. The fixed rules and the audit log stay on at every step.

## Future improvements

- A real LLM behind the `AiProvider` interface
- Recognising a rejected customer who applies again
- A check on how old a proof of address is
- Company customers, with directors and owners
- A form for creating a case on the page

## AI disclosure

**Tools.** Claude Code, in two sessions: one for planning and writing the prompts, and one for
building. The building session used Claude Opus 5.6, with a separate Claude agent for testing. No
other AI tools were used.

**What AI did.** Claude Code wrote the plan, the code, the tests and this README. The testing
agent tried to break each stage and reported problems, and the building session fixed them. The
planning session also checked the app in a browser, including the agent failure case.

**Where the decisions came from**

| Source | Decisions |
|---|---|
| My own | A separate testing agent working alongside the build; pushing after each stage; documenting the approaches in this README |
| Suggested by Claude while planning, and accepted by me | SQLite, a custom orchestrator, the agent flow, mock AI by default, limited retries and then manual review, the sanctions rule, recommendations kept separate from actions, and the audit log |
| | A person always decides on a serious identity mismatch or political exposure; rules can only make a result stricter; a reason is needed to decide differently; confidence is calculated from the evidence |
| | The seven sample cases; leaving out the real LLM |
| Suggested by Claude while building, and accepted by me | No automatic rejections; the 0.8 confidence limit; 3 attempts; no login; Reject as the expected result for the identity mismatch case; at least Refer for a sanctions hit; a reason for every referred case |
| | Added after testing: a person also decides on bad press, high country risk, an address mismatch, unknown income or deposits, or an earlier rejection; one account per case |

React, Node.js, TypeScript and the two autonomy modes were set by the task. Smaller choices in the
code were made by Claude Code.

**What I checked myself.** I ran the first version, before any agents were built, and checked that
the server and page connect. Later I ran five sample cases in the full app, in exception-only mode.
The clean customer was approved automatically. The identity mismatch, political exposure, sanctions
hit and agent failure cases went to a person.
