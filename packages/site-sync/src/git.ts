import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';

export interface GitCommitResult {
  hash: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
}

export interface GitLogEntry {
  hash: string;
  date: string;
  message: string;
  authorName: string;
}

const BASELINE_GITIGNORE = `# Managed by AI Website Manager
.env
.env.*
*.pem
*.key
id_rsa*
node_modules/
.cache/
*.log
*.incoming
*.part
*.remote-conflict-*
`;

export class GitManager {
  private git(dir: string): SimpleGit {
    return simpleGit(dir);
  }

  async init(repoDir: string): Promise<void> {
    await mkdir(repoDir, { recursive: true });
    const git = this.git(repoDir);
    const gitDir = path.join(repoDir, '.git');
    const hasOwnRepo = await stat(gitDir)
      .then((info) => info.isDirectory())
      .catch(() => false);
    if (hasOwnRepo) return;

    await git.init();
    await git.raw(['symbolic-ref', 'HEAD', 'refs/heads/main']);
    // Deterministic identity so commits work in CI and are attributable.
    await git.addConfig('user.name', 'AI Website Manager', false, 'local');
    await git.addConfig('user.email', 'agent@local', false, 'local');
    await writeFile(path.join(repoDir, '.gitignore'), BASELINE_GITIGNORE, { flag: 'wx' }).catch(
      () => undefined,
    );
  }

  async commitAll(
    repoDir: string,
    message: string,
    options: { excludePaths?: string[] } = {},
  ): Promise<GitCommitResult | null> {
    const git = this.git(repoDir);
    await git.add(['-A']);
    if (options.excludePaths && options.excludePaths.length > 0) {
      // Keep unresolved local conflict edits out of the baseline commit.
      await git.reset(['--', ...options.excludePaths]);
    }
    const status = await git.status();
    if (status.staged.length === 0) return null;
    const commit = await git.commit(message);
    if (!commit.commit) return null;
    const stats = await this.lastCommitStats(git);
    return { hash: commit.commit, ...stats };
  }

  async log(repoDir: string, limit = 20): Promise<GitLogEntry[]> {
    const log = await this.git(repoDir).log({ maxCount: limit });
    return log.all.map((entry) => ({
      hash: entry.hash,
      date: entry.date,
      message: entry.message,
      authorName: entry.author_name,
    }));
  }

  async diff(repoDir: string, from?: string, to = 'HEAD'): Promise<string> {
    const git = this.git(repoDir);
    if (!from) return git.raw(['show', '--format=', to]);
    return git.diff([from, to]);
  }

  async status(repoDir: string): Promise<{ branch: string; clean: boolean; files: number }> {
    const git = this.git(repoDir);
    const status = await git.status();
    return { branch: status.current ?? 'main', clean: status.isClean(), files: status.files.length };
  }

  private async lastCommitStats(
    git: SimpleGit,
  ): Promise<Omit<GitCommitResult, 'hash'>> {
    const raw = await git.raw([
      'diff-tree',
      '--root',
      '--no-commit-id',
      '--numstat',
      '-r',
      'HEAD',
    ]);
    let filesChanged = 0;
    let insertions = 0;
    let deletions = 0;
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      const [added, removed] = line.split('\t');
      filesChanged += 1;
      insertions += added === '-' ? 0 : Number(added) || 0;
      deletions += removed === '-' ? 0 : Number(removed) || 0;
    }
    return { filesChanged, insertions, deletions };
  }
}
