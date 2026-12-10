import type { APIRoute } from 'astro';
import { handleMcp } from '../lib/mcp.ts';

export const ALL: APIRoute = ({ request }) => handleMcp(request);
