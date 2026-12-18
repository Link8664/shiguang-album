export function handleMapRequest(request: Request, env: { AMAP_KEY?: string; AMAP_SECURITY_CODE?: string }, frameHtml: string, fetchUpstream?: typeof fetch): Promise<Response | null>;
