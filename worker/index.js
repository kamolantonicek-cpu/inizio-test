import { createHandler } from '../src/handler.mjs';
import assets from 'app-assets';

const handle = createHandler({ assets });
export default { fetch: (request, env) => handle(request, env) };
