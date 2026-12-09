import { chmod, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomToken } from './hash.js';
export async function readTextFile(path) {
    try {
        return await readFile(path, 'utf8');
    }
    catch {
        return null;
    }
}
export async function pathExists(path) {
    try {
        await stat(path);
        return true;
    }
    catch {
        return false;
    }
}
export async function ensurePrivateDir(path) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    try {
        await chmod(path, 0o700);
    }
    catch {
    }
}
export async function writePrivateFile(path, content) {
    await ensurePrivateDir(dirname(path));
    const temporary = join(dirname(path), `.${randomToken(6)}.tmp`);
    const handle = await open(temporary, 'w', 0o600);
    try {
        await handle.writeFile(content, 'utf8');
        await handle.sync();
    }
    finally {
        await handle.close();
    }
    try {
        await rename(temporary, path);
    }
    catch (error) {
        await unlink(temporary).catch(() => undefined);
        throw error;
    }
    try {
        await chmod(path, 0o600);
    }
    catch {
    }
}
export async function writeFileIfChanged(path, content) {
    const current = await readTextFile(path);
    if (current === content)
        return false;
    await writePrivateFile(path, content);
    return true;
}
export async function removeFile(path) {
    await rm(path, { force: true });
}
export async function listDirectory(path) {
    try {
        return await readdir(path);
    }
    catch {
        return [];
    }
}
export async function writeBytes(path, data) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
}
