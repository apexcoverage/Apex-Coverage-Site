export function agentReviewPreview() {
  return process.env.VERCEL_ENV === "preview" &&
    process.env.VERCEL_GIT_COMMIT_REF === "Chatty-Test-Builds" &&
    process.env.APEX_AGENT_REVIEW_PREVIEW === "1";
}

export function reviewPreviewCanCallApi(path: string, method: string) {
  if (method === "POST") {
    return path === "/api/internal/auth/login" || path === "/api/internal/auth/logout";
  }
  if (method === "GET" || method === "HEAD") {
    return ["/api/internal/auth/me", "/api/agent/leads", "/api/agent/build-reviews", "/api/agent/payments"].includes(path);
  }
  return false;
}
