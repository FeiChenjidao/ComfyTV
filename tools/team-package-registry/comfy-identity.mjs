/** Verify ComfyUI's Firebase login using Google's signed identity certificates. */
import { createPublicKey, verify } from 'node:crypto';

const certificateUrl = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export function createComfyIdentityVerifier({ projectId = 'dreamboothy', fetchCertificates = fetch, fetchAccount = fetch, now = Date.now } = {}) {
  if (!/^[a-z0-9-]{3,63}$/.test(projectId)) throw new Error('Invalid Comfy Firebase project');
  let certificates, expires = 0, refreshed = 0, pending;
  async function keys(force = false) {
    if (!force && certificates && now() < expires) return certificates;
    if (!pending) pending = (async () => {
      const response = await fetchCertificates(certificateUrl, { redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('无法取得 ComfyUI 登录验证证书，请检查服务器网络');
      const text = await response.text();
      if (text.length > 128 * 1024) throw new Error('登录验证证书过大');
      const value = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) throw new Error('无效登录验证证书');
      certificates = new Map(Object.entries(value).map(([id, pem]) => [id, createPublicKey(pem)]));
      refreshed = now();
      const maxAge = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] ?? 300);
      expires = now() + Math.min(Math.max(maxAge, 1), 3600) * 1000;
      return certificates;
    })().finally(() => { pending = undefined; });
    return pending;
  }
  return async token => {
    if (typeof token !== 'string' || token.length > 12000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new Error('请先登录 ComfyUI 账号');
    const [headerPart, payloadPart, signature] = token.split('.');
    let header, claims;
    try { header = JSON.parse(Buffer.from(headerPart, 'base64url')); claims = JSON.parse(Buffer.from(payloadPart, 'base64url')); }
    catch { throw new Error('无效的 ComfyUI 登录凭证'); }
    const timestamp = Math.floor(now() / 1000);
    // Desktop/SSO use Comfy-issued session JWTs rather than Firebase ID tokens.
    // The fixed official account endpoint validates that credential and supplies the email.
    if (typeof claims?.iss !== 'string' || !claims.iss.startsWith('https://securetoken.google.com/')) {
      if (typeof header?.alg !== 'string' || header.alg.toLowerCase() === 'none'
          || !Number.isSafeInteger(claims.exp) || claims.exp <= timestamp) throw new Error('ComfyUI 登录凭证已失效，请刷新登录信息');
      const response = await fetchAccount('https://api.comfy.org/customers/me', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error(response.status === 401 || response.status === 403
        ? 'ComfyUI 登录凭证未通过官方验证，请刷新登录信息' : 'ComfyUI 账号验证服务暂不可用，请稍后重试');
      const text = await response.text();
      if (text.length > 64 * 1024) throw new Error('ComfyUI 账号验证响应过大');
      const account = JSON.parse(text);
      if (typeof account?.id !== 'string' || !account.id || account.id.length > 128
          || typeof account.email !== 'string' || account.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email)) {
        throw new Error('ComfyUI 官方账号未返回有效邮箱');
      }
      return { subject: `${projectId}:${account.id}`, email: account.email.toLowerCase(), expiresAt: Math.min(claims.exp * 1000, now() + 3600000) };
    }
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length > 256 || header.crit
        || claims?.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`
        || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128
        || !Number.isSafeInteger(claims.exp) || claims.exp <= timestamp
        || !Number.isSafeInteger(claims.iat) || claims.iat > timestamp + 60
        || !Number.isSafeInteger(claims.auth_time) || claims.auth_time > timestamp + 60
        || (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > timestamp))
        || typeof claims.email !== 'string' || claims.email.length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email) || claims.email_verified !== true) {
      throw new Error('请使用已验证邮箱的 ComfyUI 登录账号；登录失效时请重新登录 ComfyUI');
    }
    let key = (await keys()).get(header.kid);
    // Refresh at most once per minute for a newly rotated signing key.
    if (!key && now() - refreshed >= 60000) key = (await keys(true)).get(header.kid);
    if (!key || !verify('RSA-SHA256', Buffer.from(`${headerPart}.${payloadPart}`), key, Buffer.from(signature, 'base64url'))) throw new Error('ComfyUI 登录签名验证失败');
    return { subject: `${projectId}:${claims.sub}`, email: claims.email.toLowerCase(), expiresAt: claims.exp * 1000 };
  };
}
