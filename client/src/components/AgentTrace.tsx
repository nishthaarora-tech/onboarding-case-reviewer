import {
  type AgentName,
  type AgentRun,
  agentNameSchema,
  agentProfiles,
  type Review,
} from '@onboarding/shared';
import { percent, readable } from '../labels.ts';

function describeStatus(runs: AgentRun[], reviewIsOver: boolean): string {
  const last = runs.at(-1);
  if (!last) return reviewIsOver ? 'Skipped' : 'Waiting';
  const attempts = last.attempt > 1 ? ` (attempt ${last.attempt})` : '';
  if (last.status === 'running') return `Working…${attempts}`;
  if (last.status === 'succeeded') return `Done${attempts}`;
  return reviewIsOver ? `Failed after ${last.attempt} attempts` : `Failed, trying again${attempts}`;
}

function AgentCard({ agent, review }: { agent: AgentName; review: Review }) {
  const runs = review.agentRuns.filter((run) => run.agent === agent);
  const result = runs.at(-1)?.result;
  const reviewIsOver = review.state === 'awaiting_human' || review.state === 'completed';
  const findings = result && 'findings' in result.output ? result.output.findings : [];

  return (
    <article className="agent">
      <header>
        <h4>{agentProfiles[agent].title}</h4>
        <span className={`badge badge-${runs.at(-1)?.status ?? 'waiting'}`}>
          {describeStatus(runs, reviewIsOver)}
        </span>
      </header>
      <p className="muted">{agentProfiles[agent].goal}</p>
      {runs
        .filter((run) => run.error !== null)
        .map((run) => (
          <p key={run.attempt} className="agent-error">
            Attempt {run.attempt}: {run.error}
          </p>
        ))}
      {result && (
        <>
          <p>{result.output.summary}</p>
          {findings.length > 0 && (
            <ul>
              {findings.map((finding) => (
                <li key={`${finding.code}-${finding.message}`}>
                  <strong>{readable(finding.severity)}:</strong> {finding.message}
                  <small className="muted"> Evidence: {finding.evidence.join(', ')}</small>
                </li>
              ))}
            </ul>
          )}
          <details>
            <summary>Confidence {percent(result.confidence.score)}</summary>
            <ul>
              {result.confidence.checks.map((check) => (
                <li key={check.label}>
                  {check.label}: {percent(check.available)} (weight {check.weight})
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </article>
  );
}

export function AgentTrace({ review }: { review: Review }) {
  return (
    <section>
      <h3>Agents</h3>
      <div className="agents">
        {agentNameSchema.options.map((agent) => (
          <AgentCard key={agent} agent={agent} review={review} />
        ))}
      </div>
    </section>
  );
}
