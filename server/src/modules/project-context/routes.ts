import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';
import { ProjectContextService } from './service.js';

/**
 * Project Context Folder (SPEC-01) — discovery/preview/token-count routes.
 *   GET  /repos/:id/context-docs          → discovery listing (path + folderType + tokens + usedByAgents)
 *   GET  /repos/:id/context-docs/preview  → on-disk content of one discovered/attached document
 *   POST /context-docs/token-count        → deterministic token count for arbitrary text (no model call)
 *
 * Attach/reorder for an agent or a skill lives in their own modules
 * (`agents/routes.ts`, `skills/routes.ts`) — they own the write side of the
 * respective join table. This module is read-only (US-1/US-4).
 */

const PreviewQuery = z.object({ path: z.string().min(1) });
const TokenCountBody = z.object({ text: z.string() });

export default async function projectContextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new ProjectContextService(app.container);

  app.get('/repos/:id/context-docs', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.listDocuments(workspaceId, req.params.id);
  });

  app.get(
    '/repos/:id/context-docs/preview',
    { schema: { params: IdParams, querystring: PreviewQuery } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const content = await service.preview(workspaceId, req.params.id, req.query.path);
      if (content === null) throw new NotFoundError('Document not found or unreadable');
      return { path: req.query.path, content };
    },
  );

  app.post(
    '/context-docs/token-count',
    { schema: { body: TokenCountBody } },
    async (req) => {
      await getContext(app.container, req);
      return { tokens: service.countTokens(req.body.text) };
    },
  );
}
