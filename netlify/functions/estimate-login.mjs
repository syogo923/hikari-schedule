import { isPrimaryRequest, configured, verifyOrigin, verifyPassword, readBody, createSession, publicSession, response } from '../lib/estimate-security.mjs';

export default async request => {
  if (!isPrimaryRequest(request)) return response({ error: "光ポータルの通常の公開URLからアクセスしてください。" }, 403);
  if (new URL(request.url).pathname !== "/api/estimate/login") return response({ error: "対応していないURLです。" }, 404);
  if (request.method !== 'POST') return response({ error: '対応していない操作です。' }, 405);
  if (!verifyOrigin(request)) return response({ error: 'リクエストを拒否しました。' }, 403);
  if (!configured()) return response({ error: '見積パスワードが未設定です。管理者にご確認ください。' }, 503);
  let body;
  try { body = await readBody(request, 2048); } catch { return response({ error: '入力形式が正しくありません。' }, 400); }
  if (!verifyPassword(body?.password)) return response({ error: 'パスワードが正しくありません。' }, 401);
  try {
    const session = await createSession();
    return response(publicSession(session), 200, session.cookie);
  } catch {
    return response({ error: '認証サービスに接続できません。しばらく待って再度お試しください。' }, 503);
  }
};

// Rate limit enforced by Netlify for this exact path, including on Free plans.
export const config = {
  path: '/api/estimate/login',
  rateLimit: { windowLimit: 6, windowSize: 180, aggregateBy: ['ip', 'domain'] }
};
