import { readdirSync, readFileSync } from 'fs';

/** Pss in MB from the text of /proc/<pid>/smaps_rollup, 0 when it has none. */
export function parsePssMb(smapsRollup: string): number {
  const match = /^Pss:\s+(\d+)\s*kB/m.exec(smapsRollup);
  return match ? Number(match[1]) / 1024 : 0;
}

/**
 * Process group of a process, field 5 of /proc/<pid>/stat. The name in field
 * 2 may hold spaces and parentheses, so the rest is read after the last ')'.
 */
export function parseProcessGroup(stat: string): number | null {
  const end = stat.lastIndexOf(')');
  if (end < 0) {
    return null;
  }
  // After the name: state, parent pid, process group
  const group = Number(stat.slice(end + 2).split(' ')[2]);
  return Number.isInteger(group) ? group : null;
}

/**
 * Memory in MB of each Chrome, summed over every process in its process group
 * (Chrome starts its helpers in the group of the main process). Null when
 * /proc cannot be read, as on Windows or in a sandbox that hides it.
 */
export function readChromeMemoryMb(
  groups: number[],
): Map<number, number> | null {
  let entries: string[];
  try {
    readFileSync('/proc/self/smaps_rollup');
    entries = readdirSync('/proc');
  } catch {
    return null;
  }
  const memory = new Map(groups.map((group) => [group, 0]));
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    try {
      const group = parseProcessGroup(
        readFileSync(`/proc/${entry}/stat`, 'utf8'),
      );
      if (group === null || !memory.has(group)) {
        continue;
      }
      const smaps = readFileSync(`/proc/${entry}/smaps_rollup`, 'utf8');
      memory.set(group, (memory.get(group) ?? 0) + parsePssMb(smaps));
    } catch {
      // The process exited while we looked at it.
    }
  }
  return memory;
}
