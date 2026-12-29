import { isPrimaryRequest, getSession, privateStore, verifyOrigin, readBody, unauthorized, response } from '../lib/estimate-security.mjs';

const KEY = 'rates-v1';
const TYPES = new Set(['setup', 'process', 'other']);
const BASES = new Set(['lot', 'design', 'unit']);
const UNITS = new Set(['分','時間','枚','穴','箇所','回','版','cm²','m²','式','個']);

function cleanRates(rows) {
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('加工単価は100件まで登録できます。');
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row !== 'object') throw new Error('加工単価の形式が正しくありません。');
    const id = typeof row.id === 'string' ? row.id : '';
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const rate = row.rate === '' || row.rate == null ? null : row.rate;
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || seen.has(id) || !name || name.length > 100 ||
        !TYPES.has(row.category) || !BASES.has(row.basis) || !UNITS.has(row.unit) ||
        (rate !== null && (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1e8))) {
      throw new Error('加工名・分類・計算単位・単価をご確認ください。');
    }
    seen.add(id);
    return { id, name, category: row.category, basis: row.basis, unit: row.unit, rate };
  });
}

export default async request => {
  if (!isPrimaryRequest(request)) return response({ error: "光ポータルの通常の公開URLからアクセスしてください。" }, 403);
  if (new URL(request.url).pathname !== "/api/estimate/rates") return response({ error: "対応していないURLです。" }, 404);
  try {
    if (request.method !== 'GET' && request.method !== 'PUT') return response({ error: '対応していない操作です。' }, 405);
    if (request.method === 'PUT' && !verifyOrigin(request)) return response({ error: 'リクエストを拒否しました。' }, 403);
    const store = privateStore();
    if (!await getSession(request, store)) return unauthorized();
    const current = await store.getWithMetadata(KEY, { type: 'json' });
    if (request.method === 'GET') {
      return response({ initialized: !!current, rates: current?.data?.rates || [], revision: current?.etag || '', updatedAt: current?.data?.updatedAt || '' });
    }
    let body, rates;
    try {
      body = await readBody(request);
      rates = cleanRates(body?.rates);
    } catch (error) { return response({ error: error.message.startsWith('加工') ? error.message : '入力形式が正しくありません。' }, 400); }
    if ((current?.etag || '') !== body?.revision) return response({ error: '別のPCで単価が更新されました。再読み込みしてから編集してください。' }, 409);
    const updatedAt = new Date().toISOString();
    const result = await store.setJSON(KEY, { version: 1, rates, updatedAt }, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (!result.modified) return response({ error: '別のPCで単価が更新されました。再読み込みしてから編集してください。' }, 409);
    return response({ initialized: true, rates, revision: result.etag, updatedAt });
  } catch {
    return response({ error: '加工単価マスタの通信に失敗しました。' }, 503);
  }
};

export const config = { path: '/api/estimate/rates' };
