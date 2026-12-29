import { isPrimaryRequest, configured, verifyOrigin, readBody, getSession, renewSession, revokeSession, expiredCookie, publicSession, unauthorized, response } from '../lib/estimate-security.mjs';

export default async request => {
  if (!isPrimaryRequest(request)) return response({ error: "光ポータルの通常の公開URLからアクセスしてください。" }, 403);
  if (new URL(request.url).pathname !== "/api/estimate/session") return response({ error: "対応していないURLです。" }, 404);
  try {
    if (request.method === 'GET') {
      if (!configured()) return response({ unlocked: false, configured: false });
      const session = await getSession(request);
      return session ? response(publicSession(session)) : response({ unlocked: false, configured: true });
    }
    if (request.method !== 'POST') return response({ error: '対応していない操作です。' }, 405);
    if (!verifyOrigin(request)) return response({ error: 'リクエストを拒否しました。' }, 403);
    let body;
    try { body = await readBody(request, 1024); } catch { return response({ error: '入力形式が正しくありません。' }, 400); }
    if (body?.action === 'logout') {
      await revokeSession(request);
      return response({ unlocked: false }, 200, expiredCookie());
    }
    if (body?.action !== 'renew') return response({ error: '対応していない操作です。' }, 400);
    const session = await getSession(request);
    if (!session) return unauthorized();
    let renewed = await renewSession(session);
    // A concurrent tab may have already renewed. Never recreate a revoked record.
    if (!renewed) {
      const current = await getSession(request);
      if (current) renewed = await renewSession(current);
    }
    return renewed ? response(publicSession(renewed), 200, renewed.cookie) : unauthorized();
  } catch {
    return response({ error: 'セッションを確認できません。再度お試しください。' }, 503);
  }
};

export const config = { path: '/api/estimate/session' };
