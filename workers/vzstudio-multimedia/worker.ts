import {
  handleStudioWorkerFetch,
  MediaFfmpegContainer,
  type StudioWorkerEnv,
} from '../shared/studioWorkerRuntime';

export { MediaFfmpegContainer };

export default {
  async fetch(request: Request, env: StudioWorkerEnv): Promise<Response> {
    return handleStudioWorkerFetch(request, env, 'multimedia');
  },
};
