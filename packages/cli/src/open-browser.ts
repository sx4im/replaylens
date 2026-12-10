import { spawn } from 'node:child_process';

/** Command and arguments used to open a local URL in the default browser. */
export interface BrowserOpenCommand {
  cmd: string;
  args: string[];
}

/**
 * Resolves the OS-native command to open a URL without shell interpolation.
 */
export function getBrowserOpenCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
): BrowserOpenCommand {
  if (platform === 'darwin') {
    return { cmd: 'open', args: [url] };
  }
  if (platform === 'win32') {
    return { cmd: 'cmd', args: ['/c', 'start', '', url] };
  }
  return { cmd: 'xdg-open', args: [url] };
}

/**
 * Best-effort opens a localhost URL in the user's default browser.
 * Never throws if no graphical browser is available (e.g., headless SSH/CI).
 */
export function openBrowser(url: string): void {
  if (process.env['CI'] === 'true') {
    return;
  }
  const { cmd, args } = getBrowserOpenCommand(url);
  try {
    const child = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', () => {
      // Ignore launcher errors in headless environments.
    });
    child.unref();
  } catch {
    // Ignore synchronous spawn failures in headless environments.
  }
}
