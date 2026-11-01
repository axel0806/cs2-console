// Validation for console commands typed in the web UI.

// Commands that would reveal or change credentials, or stop the server outright.
const BLOCKED = new Set(['rcon_password', 'rcon', 'sv_password', 'sv_setsteamaccount', 'password', 'quit', 'exit']);
const MAX_LENGTH = 200;

/** Returns the trimmed command, or throws with a message safe to show the user. */
export function validateCommand(input: unknown): string {
  if (typeof input !== 'string') throw new Error('Command must be a string');
  const command = input.trim();
  if (command.length === 0) throw new Error('Command is empty');
  if (command.length > MAX_LENGTH) throw new Error(`Command is longer than ${MAX_LENGTH} characters`);
  // CS2 accepts ";" to chain commands, which would bypass the blocklist.
  if (/[;\r\n\0]/.test(command)) throw new Error('Command separators are not allowed');
  const name = command.split(/\s+/)[0].toLowerCase();
  if (BLOCKED.has(name)) throw new Error(`"${name}" is blocked in the web console`);
  return command;
}
