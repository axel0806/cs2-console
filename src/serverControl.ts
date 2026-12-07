import net from 'node:net';

export type ServerAction = 'start' | 'stop' | 'restart';

interface ControlReply {
  ok?: boolean;
  state?: string;
  busy?: boolean;
  error?: string;
}

export function serverControl(
  socketPath: string,
  action: 'status' | ServerAction,
): Promise<ControlReply> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let response = '';
    socket.setEncoding('utf8');
    socket.setTimeout(action === 'status' ? 3500 : 75_000);
    socket.on('connect', () => socket.write(`${action}\n`));
    socket.on('timeout', () => socket.destroy(new Error('Server control timed out')));
    socket.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code;
      reject(['ENOENT', 'ECONNREFUSED', 'EACCES'].includes(code ?? '')
        ? new Error('Server controls are unavailable')
        : err);
    });
    socket.on('data', (chunk) => {
      response += chunk;
      if (response.length > 4096) socket.destroy(new Error('Invalid response from server controller'));
    });
    socket.on('end', () => {
      try {
        resolve(JSON.parse(response) as ControlReply);
      } catch {
        reject(new Error('Invalid response from server controller'));
      }
    });
  });
}
