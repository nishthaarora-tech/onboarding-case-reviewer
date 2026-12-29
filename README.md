# Onboarding Case Reviewer

The goal: several AI agents check a bank onboarding case and work together to recommend
Approve, Reject or Refer. **Synthetic data only.**

**Status: Stage 2 of 6.** The project setup, case types, database and sample cases are built.
The agents, workflow and review screens are not built yet.

## Setup

You need Node 26 or newer.

```sh
npm install
npm run seed       # create the database and add the sample cases
npm run dev        # then open http://127.0.0.1:5173
npm test
npm run typecheck
```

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

These are the results the finished app must give. The customer names do not hint at the
answer, and the case name and expected result are stored apart from the evidence.

## Approaches and design decisions

This table describes only what exists today. It is updated after each stage.

| Area | Approach used | Alternatives | Why this one | Trade-off |
|---|---|---|---|---|
| Orchestration | Not built yet (Stage 4). Only the list of workflow states exists. | – | – | – |
| Agent flow | Not built yet (Stages 3 and 4) | – | – | – |
| Mock vs real AI | Only the setting exists. Mock is the default, and the real option will not start without a key. The AI itself comes in Stages 3 and 6. | Always use a real LLM | Anyone can run the project free and without a key | Mock AI will not show how a real model behaves |
| Fixed safety rules | The rules engine comes in Stage 4. Today, settings cannot lower the approval threshold below 0.8. The database refuses an outcome more lenient than the AI's, and refuses an automatic rejection. | Check only in app code | A bug in the app cannot save an unsafe result | Some rules will live in two places |
| Failure handling | Not built yet (Stage 4). One sample case is marked to fail on purpose. | – | – | – |
| Autonomy modes | Not built yet (Stage 4). Only the two mode names exist. | – | – | – |
| Recommendations vs actions | Three separate tables: recommendation, decision, action. An action needs a decision, and can happen only once. Nothing writes to them yet. | One table with a status column | Advice can never be mistaken for something that was done | More tables to join |
| Typed outputs | Cases are checked with Zod when loaded, saved and read. Agent outputs come in Stage 3. | TypeScript types only | TypeScript cannot check real data while the app runs | A little extra work on each read |
| Database | SQLite, built into Node. Case details are stored as one JSON document. The review history has its own tables. | PostgreSQL; a table for every part of a case | Nothing extra to install, and a case is always read as a whole | Searching inside a case is harder, and only one process can write at a time |
| Audit log | The table exists, and the database blocks changing, removing or replacing rows. Nothing writes to it yet. | A log file | It is stored with the data it describes | Someone with access to the file could still remove the protection |
| Testing | Vitest. Database tests use a real in-memory SQLite and try to break each rule. | Fake the database | The real rules are tested, and it is still fast | The page has no tests yet |
