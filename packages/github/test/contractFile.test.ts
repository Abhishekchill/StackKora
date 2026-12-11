import { describe, expect, it } from 'vitest';
import { AppAuthError } from '../src/appAuth.ts';
import { ContractReadError, readContractFile, readRepository } from '../src/contractFile.ts';
import { TARGET, VALID, VALID_2, fakeRepo } from './fakeRepo.ts';

const read = (t: ReturnType<typeof fakeRepo>, etag: string | null = null) => readContractFile(t.auth, TARGET, 'octo/sandbox', 'main', etag);
const file = (content: string) => ({ type: 'file' as const, content });

describe('readRepository', () => {
  it('says what the repository is now, and whether it is private', async () => {
    const t = fakeRepo();
    expect(await readRepository(t.auth, TARGET)).toEqual({ fullName: 'octo/sandbox', defaultBranch: 'main', isPrivate: false, owner: { id: 3, login: 'octo', type: 'Organization' } });
    expect(t.calls.map((c) => c.url)).toEqual(['/installation/repositories']);
  });

  it('treats a repository that does not say it is public as private', async () => {
    expect((await readRepository(fakeRepo({ isPrivate: true }).auth, TARGET)).isPrivate).toBe(true);
    expect((await readRepository(fakeRepo({ isPrivate: undefined }).auth, TARGET)).isPrivate).toBe(true);
  });

  it('fails when the repository is not the one asked for, or the name is not a repository name', async () => {
    await expect(readRepository(fakeRepo().auth, { ...TARGET, repositoryId: 10 })).rejects.toThrow(ContractReadError);
    await expect(readRepository(fakeRepo({ fullName: 'octo/../x' }).auth, TARGET)).rejects.toThrow(ContractReadError);
    await expect(readRepository(fakeRepo({ fullName: 'octo/x?y=1' }).auth, TARGET)).rejects.toThrow(ContractReadError);
    await expect(readRepository(fakeRepo({ fullName: 'octo/..' }).auth, TARGET)).rejects.toThrow(ContractReadError);
  });
});

describe('readContractFile', () => {
  it('reads the default branch: no request carries a ref, so a pull request cannot change what is read', async () => {
    const t = fakeRepo({ file: file(VALID) });
    const result = await read(t);
    expect(result).toMatchObject({ kind: 'file' });
    expect(result.kind === 'file' && Buffer.from(result.bytes).toString()).toBe(VALID);
    expect(result.kind === 'file' && /^[0-9a-f]{40}$/.test(result.version)).toBe(true);
    expect(t.calls.every((c) => !c.url.includes('?') && !c.url.includes('ref='))).toBe(true);
    expect(t.calls[0]!.url).toBe('/repos/octo/sandbox/contents/.github/stackkora.yml');
  });

  it('sends the stored ETag, and a 304 reads nothing more', async () => {
    const t = fakeRepo({ file: file(VALID) });
    const first = await read(t);
    if (first.kind !== 'file' || first.etag === null) throw new Error('expected a file with an ETag');
    const before = t.calls.length;
    expect(await read(t, first.etag)).toEqual({ kind: 'unchanged' });
    expect(t.calls.slice(before).map((c) => c.headers.get('if-none-match'))).toEqual([first.etag]);
    t.repo.file = file(VALID_2);
    expect((await read(t, first.etag)).kind).toBe('file');
  });

  it('says missing when there is no file, no .github folder, or no .github at all', async () => {
    expect(await read(fakeRepo())).toEqual({ kind: 'missing' });
    expect(await read(fakeRepo({ dotGithub: 'none', file: file(VALID) }))).toEqual({ kind: 'missing' });
  });

  it('counts a symlink as broken, even one to a real file that GitHub reads through', async () => {
    for (const entry of [{ type: 'symlink' as const, target: VALID }, { type: 'symlink-out' as const }]) {
      expect(await read(fakeRepo({ file: entry }))).toMatchObject({ kind: 'broken', problem: expect.stringMatching(/symlink/) });
    }
    expect(await read(fakeRepo({ dotGithub: 'symlink', file: file(VALID) }))).toMatchObject({ kind: 'broken', problem: expect.stringMatching(/symlink/) });
  });

  it('counts a folder, a submodule and a file over 32 KiB as broken', async () => {
    expect(await read(fakeRepo({ file: { type: 'dir' } }))).toMatchObject({ kind: 'broken', problem: expect.stringMatching(/folder/) });
    expect(await read(fakeRepo({ file: { type: 'submodule' } }))).toMatchObject({ kind: 'broken', problem: expect.stringMatching(/submodule/) });
    expect(await read(fakeRepo({ file: file('#'.repeat(32 * 1024 + 1)) }))).toMatchObject({ kind: 'broken', problem: expect.stringMatching(/32 KiB/) });
    expect((await read(fakeRepo({ file: file('#'.repeat(32 * 1024)) }))).kind).toBe('file');
  });

  it('fails, and says nothing about the file, when the file changes between the two reads', async () => {
    const t = fakeRepo({ file: file(VALID), moveAfterContents: file(VALID_2) });
    await expect(read(t)).rejects.toThrow(ContractReadError);
  });

  it('fails on any other answer: unknown is not "missing"', async () => {
    for (const status of [401, 403, 429, 500, 503]) {
      await expect(read(fakeRepo({ file: file(VALID), broken: { path: '/contents/', status } })), String(status)).rejects.toThrow(new RegExp(`HTTP ${status}`));
      await expect(read(fakeRepo({ file: file(VALID), broken: { path: '/git/trees/', status } }))).rejects.toThrow(new RegExp(`HTTP ${status}`));
    }
    await expect(read(fakeRepo({ broken: { path: '/git/trees/', status: 500 } }))).rejects.toThrow(ContractReadError);
  });

  it('encodes a default branch with a slash or brackets', async () => {
    const t = fakeRepo();
    expect(await readContractFile(t.auth, TARGET, 'octo/sandbox', "rel/v1(a)'!*", null)).toEqual({ kind: 'missing' });
    expect(t.calls.at(-1)!.url).toBe('/repos/octo/sandbox/git/trees/rel%2Fv1%28a%29%27%21%2a');
  });

  it('fails when the file is "not found" but git shows it: a push came between', async () => {
    await expect(read(fakeRepo({ file: file(VALID), broken: { path: '/contents/', status: 404 } }))).rejects.toThrow(/changed/);
  });

  it('reports a token failure as itself, with its safe message', async () => {
    const t = fakeRepo({ file: file(VALID), broken: { path: '/access_tokens', status: 422 } });
    await expect(read(t)).rejects.toThrow(AppAuthError);
    await expect(readRepository(t.auth, TARGET)).rejects.toThrow(/HTTP 422/);
  });

  it('an empty repository (404, then a 409 for the tree) has no contract', async () => {
    expect(await read(fakeRepo({ broken: { path: '/git/trees/', status: 409 } }))).toEqual({ kind: 'missing' });
  });
});
