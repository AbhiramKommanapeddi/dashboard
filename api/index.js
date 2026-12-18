import { createApiRouter } from '../src/apiRouter.js';

const { handleApiRequest } = createApiRouter();

export default function handler(req, res) {
  handleApiRequest(req, res);
}
