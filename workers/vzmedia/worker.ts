import { handleHeadlessMediaRequest, type StudioWorkerEnv } from '../shared/studioWorkerRuntime';

export default {
  async fetch(request: Request, env: StudioWorkerEnv): Promise<Response> {
    return handleHeadlessMediaRequest(request, env);
  },

  async scheduled(_event: unknown, env: StudioWorkerEnv): Promise<void> {
    if (!env.STUDIO_DB) return;
    const nowIso = new Date().toISOString();
    const expired = await env.STUDIO_DB.prepare(
      `SELECT token, r2_key FROM media_temp_objects WHERE expires_at <= ? LIMIT 100`
    )
      .bind(nowIso)
      .all<{ token: string; r2_key: string }>();

    for (const row of expired.results || []) {
      if (env.MEDIA_TEMP_R2 && row.r2_key) {
        await env.MEDIA_TEMP_R2.delete(row.r2_key).catch(() => {});
      }
      await env.STUDIO_DB.prepare(`DELETE FROM media_temp_objects WHERE token = ?`)
        .bind(row.token)
        .run()
        .catch(() => {});
    }
  },
};
