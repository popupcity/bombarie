import { defineMiddleware } from 'astro:middleware';
import { COOKIE, installed, OPEN, RECOVERY, required, signedInAs, users } from './lib/auth.ts';
import { roleOf } from '../src/users.ts';
import { ensureScheduler } from './lib/scheduler.ts';
import { registerWebhook } from '../src/telegram-intake.ts';
import { telegramOf } from './lib/telegram.ts';
import { applyZone } from '../src/settings.ts';
import { root } from './lib/data.ts';

let registered = false;
let announced = false;

export const onRequest = defineMiddleware(async (context, next) => {
  applyZone(root);
  ensureScheduler();
  if (!registered && context.url.protocol === 'https:') {
    registered = true;
    const telegram = await telegramOf();
    if (telegram) void registerWebhook(telegram.token, context.url.origin);
  }
  if (!announced) {
    announced = true;
    console.log(`Recovery link: ${context.url.origin}/recover?c=${RECOVERY}`);
  }
  const { pathname } = context.url;
  if (OPEN.some((open) => pathname === open || (open.endsWith('/') && pathname.startsWith(open)))) return next();
  if (!(await required())) return next();
  if (!(await installed())) return context.redirect('/setup');
  const user = signedInAs(context.cookies.get(COOKIE)?.value);
  const role = user ? roleOf(await users(), user) : null;
  if (user && role) {
    context.locals.user = user;
    context.locals.role = role;
    return next();
  }
  if (pathname.startsWith('/api/') || pathname.startsWith('/img/')) return new Response('Not signed in.', { status: 401 });
  return context.redirect('/login');
});
