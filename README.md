# Onboarding Case Reviewer

The goal: several AI agents check a bank onboarding case and work together to recommend
Approve, Reject or Refer. **Synthetic data only.**

**Status: Stage 5 of 6.** The app works from start to finish. The README is being completed.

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

To try an upload, use `examples/upload-case.json`.

No `.env` file is needed. To change a setting, copy `.env.example` to `.env`.

## Sample cases

The files are in `server/samples`. Each case has at most one kind of problem, so it tests one thing.

| Case | Expected result | In exception-only mode | Why |
|---|---|---|---|
| Clean customer | Approve | Approved automatically | Everything is present, matches and is low risk |
| Missing document | Refer | Goes to a person | No proof of address |
| Expired document | Refer | Goes to a person | The identity document has expired |
| Identity mismatch | Reject | Goes to a person | Date of birth and ID number both differ from the document |
| Political exposure | Refer | Goes to a person | The customer is politically exposed |
| Sanctions hit | Refer | Goes to a person | The customer matches a sanctions list |
| Simulated agent failure | Refer | Goes to a person | A clean case, but the Risk agent always fails |

The customer names do not hint at the
answer, and the case name and expected result are stored apart from the evidence.

## Approaches and design decisions

This table describes only what exists today. It is updated after each stage.

| Area | Approach used | Alternatives | Why this one | Trade-off |
|---|---|---|---|---|
| Orchestration | Our own TypeScript supervisor with six fixed states and only forward moves. It is plain code, not AI. | LangGraph or another framework; letting an AI decide the next step | Every move is easy to read, test and explain | We maintain it ourselves |
| Agent flow | Completeness, Identity and Risk run in parallel. Then the Recommendation agent gets their three checked results, not the case itself. Each agent gets only the data it needs. | One large agent; running one after another | The three checks do not depend on each other, and small jobs are easier to test | More hand-offs to define |
| Mock vs real AI | Mock AI only. It follows set steps, so the same case always gets the same answer. Agents reach it through one small `AiProvider` interface. | A real LLM | Anyone can run the project free, without a key, and tests are repeatable | It does not show how a real model behaves |
| Fixed safety rules | Ten rules read the case itself, not the AI's answer, so they work even if the AI misses something. A rule can only make the outcome stricter. The database repeats the most important ones. | Put the rules in the AI's instructions; check only in app code | An AI can ignore an instruction, but not these rules | Some rules live in two places |
| Failure handling | Each agent has a time limit and up to 3 attempts, and the whole review has a time limit. After that the case goes to a person, with the findings that did work. A review interrupted by a restart also goes to a person. | Retry for ever; fail the whole review | It always ends, and no case is lost | A short outage can send good cases to people |
| Autonomy modes | **Human approval:** a person decides every case. **Exception only:** the system approves only if approval is still the outcome after all the rules. It never rejects. | Full autonomy; a separate limit for every risk type | Wrongly refusing a customer is serious, so a person always does it | Clear rejections still need a person |
| Recommendations vs actions | Three separate tables: recommendation, decision, action. An action needs a saved decision and must match it. An account is opened only once per case. Actions are simulated. | One table with a status column | Advice can never be mistaken for something that was done | More tables to join |
| Typed outputs | Zod checks every agent's input and output while the app runs. An answer is refused if a part is missing, or if it cites evidence that is not in the case. | TypeScript types only; free text | TypeScript cannot check real data while the app runs | A good answer in the wrong shape is refused too |
| Database | SQLite, built into Node. Case details are stored as one JSON document. The review history has its own tables. | PostgreSQL; a table for every part of a case | Nothing extra to install, and a case is always read as a whole | Searching inside a case is harder, and only one process can write at a time |
| Audit log | Every step is saved: state changes, each agent attempt, rules, decisions with reasons, and actions. The database blocks changing, removing or replacing audit rows, decisions and actions. | A log file | It is stored with the data it describes | Someone with access to the file could still remove the protection |
| Confidence | Calculated by our code, never by the AI: the share of needed evidence that is really there, with important evidence counting more. The recommendation takes the lowest of its three inputs. | Ask the AI how sure it is | The AI cannot talk its way past the limit | It measures how complete the evidence is, not the chance of being right |
| Testing | Vitest, with the real workflow and API on an in-memory SQLite. Tests try to break each rule, including with an AI that approves everything. | Fake the database and the workflow | The real rules are tested, and it is still fast | The page has no automated tests. It was checked by hand in a browser |
