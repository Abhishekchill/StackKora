import { describe, expect, it } from 'vitest';
import { routeEvent } from '../src/events.ts';
import { jobKey } from '../src/queue.ts';

const SHA = 'a'.repeat(40);
const repo = (extra: object = {}) => ({ id: 7, private: false, default_branch: 'main', ...extra });
/** Every repository event of an App names its installation; installation events carry their own. */
const job = (event: string, payload: object) => {
  const routed = routeEvent(event, { installation: { id: 5 }, ...payload });
  if (routed.outcome !== 'job') throw new Error(`expected a job, got ${JSON.stringify(routed)}`);
  return routed;
};

describe('pull request events', () => {
  for (const action of ['opened', 'reopened', 'synchronize', 'edited', 'ready_for_review', 'converted_to_draft', 'closed', 'labeled', 'unlabeled', 'review_requested', 'review_request_removed']) {
    it(`pull_request ${action} becomes a pr job`, () => {
      expect(job('pull_request', { action, repository: repo(), pull_request: { number: 12 } })).toEqual({
        outcome: 'job', job: { kind: 'pr', installationId: 5, repositoryId: 7, prNumber: 12 }, action, repositoryId: 7,
      });
    });
  }
  for (const action of ['submitted', 'dismissed']) {
    it(`pull_request_review ${action} becomes a pr job`, () => {
      expect(job('pull_request_review', { action, repository: repo(), pull_request: { number: 3 } }).job).toEqual({ kind: 'pr', installationId: 5, repositoryId: 7, prNumber: 3 });
    });
  }
  it('ignores other actions of these events', () => {
    for (const [event, action] of [['pull_request', 'assigned'], ['pull_request', 'locked'], ['pull_request_review', 'edited']] as const) {
      expect(routeEvent(event, { action, repository: repo(), pull_request: { number: 1 } })).toEqual({ outcome: 'ignored', reason: 'action' });
    }
  });
  it('ignores a missing or non-text action', () => {
    expect(routeEvent('pull_request', { repository: repo(), pull_request: { number: 1 } })).toEqual({ outcome: 'ignored', reason: 'action' });
    expect(routeEvent('pull_request', { action: 5, repository: repo(), pull_request: { number: 1 } })).toEqual({ outcome: 'ignored', reason: 'action' });
    expect(routeEvent('pull_request', null)).toEqual({ outcome: 'ignored', reason: 'action' });
    expect(routeEvent('pull_request', 'text')).toEqual({ outcome: 'ignored', reason: 'action' });
  });
});

describe('commit and issue events', () => {
  it('check_run completed, workflow_run requested or completed, and status become commit jobs', () => {
    expect(job('check_run', { action: 'completed', repository: repo(), check_run: { head_sha: SHA } }).job).toEqual({ kind: 'commit', installationId: 5, repositoryId: 7, sha: SHA });
    expect(job('workflow_run', { action: 'requested', repository: repo(), workflow_run: { head_sha: SHA } }).job).toEqual({ kind: 'commit', installationId: 5, repositoryId: 7, sha: SHA });
    expect(job('workflow_run', { action: 'completed', repository: repo(), workflow_run: { head_sha: SHA } }).job).toEqual({ kind: 'commit', installationId: 5, repositoryId: 7, sha: SHA });
    const status = job('status', { repository: repo(), sha: SHA });
    expect(status.job).toEqual({ kind: 'commit', installationId: 5, repositoryId: 7, sha: SHA });
    expect(status.action).toBeNull();
  });
  it('ignores the other actions of check_run and workflow_run', () => {
    expect(routeEvent('check_run', { action: 'created', repository: repo(), check_run: { head_sha: SHA } })).toEqual({ outcome: 'ignored', reason: 'action' });
    expect(routeEvent('workflow_run', { action: 'in_progress', repository: repo(), workflow_run: { head_sha: SHA } })).toEqual({ outcome: 'ignored', reason: 'action' });
  });
  it('refuses a sha that is not a sha', () => {
    for (const head_sha of ['abc', 'abcd', 'a'.repeat(10), 'a'.repeat(39), 'a'.repeat(65), 'A'.repeat(40), `${SHA}\n`, 'g'.repeat(40), 5]) {
      expect(routeEvent('check_run', { action: 'completed', installation: { id: 5 }, repository: repo(), check_run: { head_sha } }).outcome).toBe('malformed');
    }
    expect(routeEvent('check_run', { action: 'completed', installation: { id: 5 }, repository: repo(), check_run: { head_sha: 'a'.repeat(64) } }).outcome).toBe('job');
  });
  for (const action of ['labeled', 'unlabeled', 'closed', 'reopened', 'deleted', 'transferred']) {
    it(`issues ${action} becomes an issue job`, () => {
      expect(job('issues', { action, repository: repo(), issue: { number: 9 } }).job).toEqual({ kind: 'issue', installationId: 5, repositoryId: 7, issueNumber: 9 });
    });
  }
  it('ignores issues opened, edited and assigned', () => {
    for (const action of ['opened', 'edited', 'assigned']) expect(routeEvent('issues', { action, repository: repo(), issue: { number: 9 } })).toEqual({ outcome: 'ignored', reason: 'action' });
  });
});

describe('push', () => {
  it('is a contract trigger only on the default branch', () => {
    expect(job('push', { ref: 'refs/heads/main', repository: repo() }).job).toEqual({ kind: 'contract', installationId: 5, repositoryId: 7 });
    expect(job('push', { ref: 'refs/heads/trunk', repository: repo({ default_branch: 'trunk' }) }).job).toEqual({ kind: 'contract', installationId: 5, repositoryId: 7 });
    expect(routeEvent('push', { ref: 'refs/heads/feature', repository: repo() })).toEqual({ outcome: 'ignored', reason: 'branch' });
    expect(routeEvent('push', { ref: 'refs/tags/main', repository: repo() })).toEqual({ outcome: 'ignored', reason: 'branch' });
    expect(routeEvent('push', { ref: 'refs/heads/main', repository: repo({ default_branch: undefined }) })).toEqual({ outcome: 'ignored', reason: 'branch' });
  });
});

describe('installation events', () => {
  it('installation created lists only the public repositories', () => {
    const routed = job('installation', { action: 'created', installation: { id: 5 }, repositories: [{ id: 1, private: false }, { id: 2, private: true }, { id: 3 }, { id: 4, private: false }] });
    expect(routed.job).toEqual({ kind: 'installation', installationId: 5, action: 'created', repositoryIds: [1, 4] });
    expect(routed.repositoryId).toBeNull();
  });
  it('deleted, suspend and unsuspend need no list', () => {
    for (const action of ['deleted', 'suspend', 'unsuspend']) {
      expect(job('installation', { action, installation: { id: 5 } }).job).toEqual({ kind: 'installation', installationId: 5, action, repositoryIds: [] });
    }
  });
  it('installation_repositories added and removed read their own list', () => {
    const body = { installation: { id: 5 }, repositories_added: [{ id: 1, private: false }], repositories_removed: [{ id: 2, private: false }, { id: 3, private: true }] };
    expect(job('installation_repositories', { action: 'added', ...body }).job).toEqual({ kind: 'installation', installationId: 5, action: 'added', repositoryIds: [1] });
    expect(job('installation_repositories', { action: 'removed', ...body }).job).toEqual({ kind: 'installation', installationId: 5, action: 'removed', repositoryIds: [2] });
  });
  it('ignores other actions', () => {
    expect(routeEvent('installation', { action: 'new_permissions_accepted', installation: { id: 5 } })).toEqual({ outcome: 'ignored', reason: 'action' });
  });
  it('is malformed without an installation id', () => {
    expect(routeEvent('installation', { action: 'created' }).outcome).toBe('malformed');
  });
});

describe('private repositories and unknown events', () => {
  it('drops a private repository, and one that does not say', () => {
    const body = { action: 'opened', pull_request: { number: 1 } };
    expect(routeEvent('pull_request', { ...body, repository: repo({ private: true }) })).toEqual({ outcome: 'ignored', reason: 'private' });
    expect(routeEvent('pull_request', { ...body, repository: repo({ private: undefined }) })).toEqual({ outcome: 'ignored', reason: 'private' });
    expect(routeEvent('pull_request', { ...body, repository: repo({ private: 'false' }) }).outcome).toBe('malformed');
  });
  it('ignores events we do not use, including odd names', () => {
    for (const event of ['ping', 'star', 'issue_comment', 'constructor', '__proto__', 'toString', '']) {
      expect(routeEvent(event, { action: 'opened', repository: repo() }), event).toEqual({ outcome: 'ignored', reason: 'event' });
    }
  });
  it('is malformed when an id is missing, not a whole number, or not positive', () => {
    expect(routeEvent('pull_request', { action: 'opened', installation: { id: 5 }, repository: repo(), pull_request: {} }).outcome).toBe('malformed');
    for (const number of [0, -1, 1.5, '1', 2 ** 60]) {
      expect(routeEvent('pull_request', { action: 'opened', installation: { id: 5 }, repository: repo(), pull_request: { number } }).outcome, String(number)).toBe('malformed');
    }
    expect(routeEvent('pull_request', { action: 'opened', installation: { id: 5 }, repository: repo({ id: 0 }), pull_request: { number: 1 } }).outcome).toBe('malformed');
  });
});

describe('the installation of a repository event', () => {
  const event = { action: 'opened', repository: repo(), pull_request: { number: 1 } };
  it('is required: without it no token can be asked for', () => {
    expect(routeEvent('pull_request', event).outcome).toBe('malformed');
    for (const installation of [{}, { id: 0 }, { id: '5' }, null]) expect(routeEvent('pull_request', { ...event, installation }).outcome).toBe('malformed');
  });
  it('is the one the event names', () => {
    expect(job('pull_request', { ...event, installation: { id: 77 } }).job).toMatchObject({ installationId: 77 });
  });
  it('does not make a private repository or another branch malformed: those are dropped first', () => {
    expect(routeEvent('pull_request', { ...event, repository: repo({ private: true }) })).toEqual({ outcome: 'ignored', reason: 'private' });
    expect(routeEvent('push', { ref: 'refs/heads/feature', repository: repo() })).toEqual({ outcome: 'ignored', reason: 'branch' });
  });
});

describe('what a job may hold', () => {
  it('never carries a title, body, branch name or file name', () => {
    const hostile = 'HOSTILE-CANARY';
    const payload = {
      action: 'opened',
      repository: repo({ name: hostile, full_name: hostile }),
      pull_request: { number: 1, title: hostile, body: hostile, head: { ref: hostile }, user: { login: hostile } },
      sender: { login: hostile },
    };
    expect(JSON.stringify(job('pull_request', payload))).not.toContain(hostile);
  });
});

describe('jobKey', () => {
  it('is the repository for repository jobs and the installation for installation jobs', () => {
    expect(jobKey({ kind: 'pr', installationId: 5, repositoryId: 7, prNumber: 1 })).toBe('7');
    expect(jobKey({ kind: 'contract', installationId: 5, repositoryId: 7 })).toBe('7');
    expect(jobKey({ kind: 'installation', installationId: 7, action: 'created', repositoryIds: [] })).toBe('installation-7');
  });
});
