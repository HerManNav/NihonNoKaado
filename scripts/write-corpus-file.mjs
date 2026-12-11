import {readFile, rename, unlink, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

const transient = new Set(['EACCES', 'EBUSY', 'EPERM', 'UNKNOWN']);

export async function writeCorpusFile(target, content) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  const previous = await readFile(target).catch(error => {
    if (error.code !== 'ENOENT' && !transient.has(error.code)) throw error;
    return null;
  });
  if (previous?.equals(bytes)) return;
  const temporary = new URL(target.href + `.tmp-${process.pid}`);
  await writeFile(temporary, bytes);
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temporary, target);
        break;
      } catch (error) {
        if (attempt === 7 || !transient.has(error.code)) throw error;
        await delay(120 * (attempt + 1));
      }
    }
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}
