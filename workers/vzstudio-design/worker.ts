import {
  AssetRawArchiveContainer,
  handleStudioWorkerFetch,
  type StudioWorkerEnv,
} from '../shared/studioWorkerRuntime';

export { AssetRawArchiveContainer };

export default {
  async fetch(request: Request, env: StudioWorkerEnv): Promise<Response> {
    return handleStudioWorkerFetch(request, env, 'design');
  },
};
