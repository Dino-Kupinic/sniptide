export function forwardRequest(request: Request, headers: Headers, body?: ArrayBuffer) {
  return new Request(request.url, { method: request.method, headers, body })
}
