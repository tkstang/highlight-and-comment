import { request } from 'node:http';

export interface HttpAnswer {
  status: number;
  headers: Record<string, string>;
  text: string;
}
export type Http = (request: {
  url: string;
  headers: Record<string, string>;
  body: string;
  /** Gives up after so many milliseconds. */
  timeout?: number;
}) => Promise<HttpAnswer>;

/** The other side was never reached, so nothing can have happened there. */
export class NotReached extends Error {}

/**
 * One POST to a program on this machine. Obsidian's own `requestUrl` follows
 * redirects and may repeat a request by itself; with a token in it, neither
 * may happen. A redirect comes back as the answer it is.
 */
export const postHere =
  (usual = 60_000): Http =>
  ({ url, headers, body, timeout = usual }) =>
    new Promise((resolve, reject) => {
      const call = request(
        url,
        {
          method: 'POST',
          agent: false,
          signal: AbortSignal.timeout(timeout),
          headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
        },
        (answer) => {
          const parts: Buffer[] = [];
          answer.on('data', (part: Buffer) => parts.push(part));
          answer.on('error', reject);
          answer.on('end', () =>
            resolve({
              status: answer.statusCode ?? 0,
              headers: Object.fromEntries(
                Object.entries(answer.headers).map(([name, value]) => [
                  name,
                  String(value),
                ]),
              ),
              text: Buffer.concat(parts).toString('utf8'),
            }),
          );
        },
      );
      call.on('error', (error: NodeJS.ErrnoException) =>
        reject(error.code === 'ECONNREFUSED' ? new NotReached() : error),
      );
      call.end(body);
    });
