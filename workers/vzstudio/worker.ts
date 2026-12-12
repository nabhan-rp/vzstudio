import {
  handleStudioWorkerFetch,
  StudioCollabRoomDO,
  type StudioWorkerEnv,
} from '../shared/studioWorkerRuntime';

export { StudioCollabRoomDO };

export default {
  async fetch(request: Request, env: StudioWorkerEnv): Promise<Response> {
    return handleStudioWorkerFetch(request, env, 'studio-hub');
  },
};
