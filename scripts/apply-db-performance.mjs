import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const command = process.platform === 'win32' ? 'docker.exe' : 'docker';
const performanceSql = readFileSync(
    new URL('../db/performance.sql', import.meta.url),
);
const result = spawnSync(
    command,
    [
        'compose',
        'exec',
        '-T',
        'icv-database',
        'sh',
        '-ec',
        'psql -X -v ON_ERROR_STOP=1 -p 5333 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f -',
    ],
    {
        cwd: process.cwd(),
        input: performanceSql,
        stdio: ['pipe', 'inherit', 'inherit'],
        windowsHide: true,
    },
);

if (result.error) {
    throw result.error;
}

process.exit(result.status ?? 1);
