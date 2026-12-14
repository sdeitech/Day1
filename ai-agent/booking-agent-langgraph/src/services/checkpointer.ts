import { MemorySaver, type BaseCheckpointSaver } from '@langchain/langgraph';
import type { Logger } from 'pino';

export interface CheckpointerHandle {
  saver: BaseCheckpointSaver;
  kind: 'memory' | 'redis';
  close(): Promise<void>;
}

/**
 * Checkpointer factory. Uses Redis (@langchain/langgraph-checkpoint-redis) when REDIS_URL is set and reachable;
 * otherwise falls back to the in-memory saver (state is then lost on restart, which the API tolerates by
 * rebuilding context from `history`). The access token is never part of the state, so nothing secret is stored.
 */
export async function createCheckpointer(redisUrl: string | undefined, logger?: Logger): Promise<CheckpointerHandle> {
  if (redisUrl) {
    try {
      const mod = await import('@langchain/langgraph-checkpoint-redis');
      const saver = await mod.RedisSaver.fromUrl(redisUrl);
      logger?.info('using Redis checkpointer');
      return {
        saver,
        kind: 'redis',
        close: async () => {
          await saver.end();
        },
      };
    } catch (e) {
      logger?.warn({ err: e instanceof Error ? e.message : String(e) }, 'Redis checkpointer unavailable, falling back to MemorySaver');
    }
  }
  return { saver: new MemorySaver(), kind: 'memory', close: async () => undefined };
}
