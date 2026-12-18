const descriptions: Record<string, string> = {
  '10001': 'Key 无效或已过期',
  '10002': '服务未授权',
  '10003': '超过日调用额度',
  '10004': '调用频率超限',
  '10005': 'IP 白名单不匹配',
  '10006': '域名白名单不匹配',
  '10007': '签名校验失败',
  '10008': '安全码校验失败',
  '10009': 'Key 与请求的平台不匹配',
  '10010': 'IP 调用量超限',
  '10021': '应用调用频率超限',
  '10023': '服务调用频率超限',
  '10029': '账号调用频率超限',
  INVALID_USER_KEY: 'Key 无效或已过期',
  INVALID_USER_DOMAIN: '域名白名单不匹配',
  INVALID_USER_IP: 'IP 白名单不匹配',
  DAILY_QUERY_OVER_LIMIT: '超过日调用额度',
  ACCESS_TOO_FREQUENT: '调用频率超限',
  USERKEY_PLAT_NOMATCH: 'Key 与请求的平台不匹配',
  TIMEOUT: '超时',
  CONVERT_FAILED: '失败',
};

export function amapCode(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return 'CONVERT_FAILED';
  const code = String(value);
  return /^(\d{5}|[A-Z_]{3,48})$/.test(code) ? code : 'CONVERT_FAILED';
}

export function describeAmapCode(code: string): string {
  const description = Object.hasOwn(descriptions, code) ? descriptions[code] : undefined;
  if (code === 'TIMEOUT' || code === 'CONVERT_FAILED') return description!;
  return description ? `${description}（${code}）` : `失败（${code}）`;
}
