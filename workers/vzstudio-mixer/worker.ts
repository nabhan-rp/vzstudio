import { handleStudioWorkerFetch, type StudioWorkerEnv } from '../shared/studioWorkerRuntime';

export default {
  async fetch(request: Request, env: StudioWorkerEnv): Promise<Response> {
    return handleStudioWorkerFetch(request, env, 'mixer');
  },
};
