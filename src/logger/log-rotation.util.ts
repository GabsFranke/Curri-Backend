import * as fs from 'fs';
import * as path from 'path';

/**
 * Rotates log files at application startup
 * This function should be called before the NestJS application is created
 * to ensure logs are rotated before any application code runs
 */
export function rotateLogs(): void {
  const logsDirectory = path.join(process.cwd(), 'logs');
  if (!fs.existsSync(logsDirectory)) {
    fs.mkdirSync(logsDirectory, { recursive: true });
  }

  try {
    const prev5Path = path.join(logsDirectory, 'prev5');
    if (fs.existsSync(prev5Path)) {
      fs.rmSync(prev5Path, { recursive: true, force: true });
    }

    for (let i = 4; i >= 1; i--) {
      const prevPath = path.join(logsDirectory, `prev${i}`);
      if (fs.existsSync(prevPath)) {
        fs.renameSync(prevPath, path.join(logsDirectory, `prev${i + 1}`));
      }
    }

    const currentPath = path.join(logsDirectory, 'current');
    if (fs.existsSync(currentPath)) {
      fs.renameSync(currentPath, path.join(logsDirectory, 'prev1'));
    }

    fs.mkdirSync(currentPath, { recursive: true });

    console.log('🪵 Logs rotated successfully');
  } catch (error) {
    console.error('🚨 Failed to rotate logs:', error);
  }
}
