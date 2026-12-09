// Usage: node experiments/run.ts <command> [pull request number] [conclusion]
import { connect } from './github.ts';

const [command, prArg, conclusion] = process.argv.slice(2);
const commands = ['setup', 'labels', 'ci-waiting', 'ci-source', 'linked-issue', 'status'];
if (!command || !commands.includes(command)) {
  throw new Error(`Command must be one of: ${commands.join(', ')}`);
}

const gh = await connect();
const base = `/repos/${gh.repo}`;
// JSON.stringify also neutralises control characters in names written by outsiders.
const show = (label: string, value: unknown) => console.log(label, JSON.stringify(value, null, 2));

async function get(path: string) {
  const reply = await gh.api('GET', path);
  if (!reply.ok) throw new Error(`GET ${path}: ${reply.status} ${reply.data?.message}`);
  return reply.data;
}

async function pull() {
  if (!/^\d+$/.test(prArg ?? '')) throw new Error('Give the pull request number.');
  const pr = await get(`${base}/pulls/${prArg}`);
  show('pull request', {
    fromFork: pr.head.repo?.full_name !== gh.repo,
    authorAssociation: pr.author_association,
    base: pr.base.ref,
    head: pr.head.sha,
  });
  return pr;
}

async function write(label: string, method: string, path: string, body?: object) {
  const reply = await gh.api(method, path, body);
  show(label, { status: reply.status, ok: reply.ok, message: reply.data?.message });
  return reply;
}

async function checkRun(name: string, sha: string, result: string) {
  return write(`check run "${name}" ${result}`, 'POST', `${base}/check-runs`, {
    name,
    head_sha: sha,
    ...(result === 'in_progress' ? { status: result } : { conclusion: result }),
    output: { title: `Experiment: ${result}`, summary: 'Posted by a throwaway script.' },
  });
}

if (command === 'setup') {
  show('repo', gh.repo);
  show('permissions', gh.permissions);
}

if (command === 'labels') {
  const pr = await pull();
  const label = 'experiment/label';
  await write('create label (422 = already exists)', 'POST', `${base}/labels`, { name: label, color: 'ededed' });
  await write('apply label', 'POST', `${base}/issues/${pr.number}/labels`, { labels: [label] });
  await write('post comment', 'POST', `${base}/issues/${pr.number}/comments`, { body: 'Experiment comment.' });
}

if (command === 'ci-waiting') {
  const pr = await pull();
  const runs = await get(`${base}/actions/runs?head_sha=${pr.head.sha}`);
  show('workflow runs', runs.workflow_runs.map((r: Record<string, unknown>) => ({
    name: r.name, event: r.event, status: r.status, conclusion: r.conclusion,
  })));
  const checks = await get(`${base}/commits/${pr.head.sha}/check-runs`);
  show('check runs', checks.total_count);
}

if (command === 'ci-source') {
  const pr = await pull();
  await checkRun('test', pr.head.sha, 'success'); // an impostor with the same name as the real job
  const checks = await get(`${base}/commits/${pr.head.sha}/check-runs?filter=all&per_page=100`);
  show('check runs', checks.check_runs.map((c: { name: string; conclusion: string; app: { id: number; slug: string } }) => ({
    name: c.name, conclusion: c.conclusion, appId: c.app.id, appSlug: c.app.slug,
  })));
}

if (command === 'linked-issue') {
  const pr = await pull();
  const reply = await gh.api('POST', '/graphql', {
    query: `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          closingIssuesReferences(first: 10) {
            nodes { number state repository { nameWithOwner } labels(first: 20) { nodes { name } } }
          }
        }
      }
    }`,
    variables: { owner: gh.owner, name: gh.name, number: pr.number },
  });
  show('reply', reply.data);
}

if (command === 'status') {
  const allowed = ['success', 'failure', 'neutral', 'action_required', 'in_progress'];
  if (!conclusion || !allowed.includes(conclusion)) throw new Error(`Give one of: ${allowed.join(', ')}`);
  const pr = await pull();
  // One name per state, so all five show side by side on the PR page.
  await checkRun(`stackkora-${conclusion}`, pr.head.sha, conclusion);
}
