/** Reject requests buffered by a pre-deployment proxy before any body or store handling. */
export function rejectStaleProxyRequest(request, response, generation?: string) {
  if (!generation) return false;
  if ((request.method === "GET" && request.url === "/api/health")
    || (request.method === "POST" && request.url === "/api/mqtt/auth")) return false;
  const occurrences = (request.rawHeaders || []).filter((value, index) => index % 2 === 0 && String(value).toLowerCase() === "x-infini-release").length;
  if (occurrences <= 1 && request.headers["x-infini-release"] === generation) return false;
  response.statusCode = 503;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Connection", "close");
  response.setHeader("Retry-After", "2");
  response.end(JSON.stringify({ code: "SERVICE_RESTARTING", message: "Service is restarting. Please retry." }));
  return true;
}
