export async function apiRequest(endpoint, options = {}) {
  const token = localStorage.getItem("paypact_token");
  const isFormData = options.body instanceof FormData;
  const response = await fetch(endpoint, {
    ...options,
    headers: {
      ...(!isFormData ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token) logoutUser();
    const error = new Error(data.message || "Something went wrong.");
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

export async function apiFileRequest(endpoint) {
  const token = localStorage.getItem("paypact_token");
  const response = await fetch(endpoint, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message || "Unable to download this file.");
  }
  return response.blob();
}

export async function requestRegistrationEmailOtp(registrationData) {
  return apiRequest("/api/auth/email-verification/request", {
    method: "POST",
    body: JSON.stringify(registrationData),
  });
}

export async function resendRegistrationEmailOtp(email) {
  return apiRequest("/api/auth/email-verification/resend", {
    method: "POST",
    body: JSON.stringify({ email })
  });
}

export async function verifyRegistrationEmailOtp(email, otp) {
  const data = await apiRequest("/api/auth/email-verification/verify", {
    method: "POST",
    body: JSON.stringify({ email, otp })
  });
  localStorage.setItem("paypact_token", data.token);
  localStorage.setItem("paypact_user", JSON.stringify(data.user));
  return data;
}

export async function loginUser(credentials) {
  const data = await apiRequest("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });
  localStorage.setItem("paypact_token", data.token);
  localStorage.setItem("paypact_user", JSON.stringify(data.user));
  return data;
}

export async function googleSignIn(credential, role) {
  const data = await apiRequest("/api/auth/google", {
    method: "POST",
    body: JSON.stringify({ credential, ...(role ? { role } : {}) }),
  });
  if (data.token) {
    localStorage.setItem("paypact_token", data.token);
    localStorage.setItem("paypact_user", JSON.stringify(data.user));
  }
  return data;
}

export async function registerWithGoogle(credential, registration) {
  const data = await apiRequest("/api/auth/google/register", {
    method: "POST",
    body: JSON.stringify({ credential, registration })
  });
  localStorage.setItem("paypact_token", data.token);
  localStorage.setItem("paypact_user", JSON.stringify(data.user));
  return data;
}

export async function requestPasswordReset(email) {
  return apiRequest("/api/auth/forgot-password/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function verifyPasswordReset(email, otp) {
  return apiRequest("/api/auth/forgot-password/verify", {
    method: "POST",
    body: JSON.stringify({ email, otp }),
  });
}

export async function resetPassword(resetToken, newPassword) {
  return apiRequest("/api/auth/forgot-password/reset", {
    method: "POST",
    body: JSON.stringify({ resetToken, newPassword }),
  });
}

export function logoutUser() {
  localStorage.removeItem("paypact_token");
  localStorage.removeItem("paypact_user");
}

export async function getCurrentUser() {
  return apiRequest("/api/auth/me");
}

export async function updateProfile(profile) {
  return apiRequest("/api/auth/profile", {
    method: "PATCH",
    body: JSON.stringify(profile),
  });
}

export async function cleanupTestData(confirmation) {
  return apiRequest("/api/admin/test-cleanup", {
    method: "POST",
    body: JSON.stringify({ confirmation })
  });
}

export async function getMyProjects() {
  return apiRequest("/api/projects");
}

export async function getAvailableProjects(search = "") {
  return apiRequest(`/api/projects/available?search=${encodeURIComponent(search)}`);
}

export async function getFreelancers(search = "") {
  return apiRequest(`/api/projects/freelancers?search=${encodeURIComponent(search)}`);
}

export async function createProject(projectData) {
  return apiRequest("/api/projects", {
    method: "POST",
    body: JSON.stringify(projectData),
  });
}

export async function configureProjectPhases(projectId, phases) {
  return apiRequest(`/api/projects/${projectId}/phases`, {
    method: "POST",
    body: JSON.stringify({ phases }),
  });
}

export async function replaceProjectPhases(projectId, phases) {
  return apiRequest(`/api/projects/${projectId}/phases`, {
    method: "PUT",
    body: JSON.stringify({ phases }),
  });
}

export async function submitPhaseWork(projectId, phaseId, submission, files) {
  const body = new FormData();
  for (const [key, value] of Object.entries(submission)) body.set(key, value || "");
  for (const file of files) body.append("attachments", file);
  return apiRequest(`/api/projects/${projectId}/phases/${phaseId}/submit`, { method: "POST", body });
}

export async function reviewPhaseSubmission(projectId, phaseId, submissionId, action, note = "") {
  return apiRequest(`/api/projects/${projectId}/phases/${phaseId}/submissions/${submissionId}/review`, {
    method: "PATCH",
    body: JSON.stringify({ action, note }),
  });
}

export async function retryPhasePayment(projectId, phaseId) {
  return apiRequest(`/api/projects/${projectId}/phases/${phaseId}/payment/retry`, { method: "POST" });
}

export async function getProjectPhases(projectId) {
  return apiRequest(`/api/projects/${projectId}/phases`);
}

export async function addMilestone(projectId, milestoneData) {
  return apiRequest(`/api/projects/${projectId}/milestones`, {
    method: "POST",
    body: JSON.stringify(milestoneData),
  });
}

export async function acceptProject(projectId) {
  return apiRequest(`/api/projects/${projectId}/accept`, { method: "PATCH" });
}

export async function assignFreelancer(projectId, freelancerId) {
  return apiRequest(`/api/projects/${projectId}/assign`, {
    method: "PATCH",
    body: JSON.stringify({ freelancerId }),
  });
}

export async function reassignProject(projectId) {
  return apiRequest(`/api/projects/${projectId}/reassign`, { method: "PATCH" });
}

export async function cancelProject(projectId) {
  return apiRequest(`/api/projects/${projectId}/cancel`, { method: "PATCH" });
}

export async function submitMilestone(projectId, milestoneId, note = "") {
  return apiRequest(`/api/projects/${projectId}/milestones/${milestoneId}/submit`, {
    method: "PATCH",
    body: JSON.stringify({ note }),
  });
}

export async function approveMilestone(projectId, milestoneId) {
  return apiRequest(`/api/projects/${projectId}/milestones/${milestoneId}/approve`, {
    method: "PATCH",
  });
}

export async function requestMilestoneRevision(projectId, milestoneId, note) {
  return apiRequest(`/api/projects/${projectId}/milestones/${milestoneId}/revision`, {
    method: "PATCH",
    body: JSON.stringify({ note }),
  });
}

export async function recordDemoFunding(projectId) {
  return apiRequest(`/api/projects/${projectId}/fund`, { method: "POST" });
}

export async function getNotifications() {
  return apiRequest("/api/notifications");
}

export async function markNotificationRead(notificationId) {
  return apiRequest(`/api/notifications/${notificationId}/read`, { method: "PATCH" });
}

export async function markAllNotificationsRead() {
  return apiRequest("/api/notifications/read-all", { method: "PATCH" });
}

export async function submitCompletedProject(projectId, milestoneId, submission, files) {
  const body = new FormData();
  body.set("milestoneId", milestoneId);
  for (const [key, value] of Object.entries(submission)) body.set(key, value || "");
  for (const file of files) body.append("attachments", file);
  return apiRequest(`/api/submissions/projects/${projectId}`, { method: "POST", body });
}

export async function reviewProjectSubmission(submissionId, action, note = "") {
  return apiRequest(`/api/submissions/${submissionId}/review`, {
    method: "PATCH",
    body: JSON.stringify({ action, note }),
  });
}

export async function getVscodeStatus() {
  return apiRequest("/api/integrations/workspace/status");
}

export async function generateWorkspaceCode(projectId) {
  return apiRequest(`/api/integrations/workspace/projects/${projectId}/code`, { method: "POST" });
}

export async function revokeWorkspaceAccess(projectId) {
  return apiRequest(`/api/integrations/workspace/revoke/${projectId}`, { method: "POST" });
}

export async function getProjectDeployments(projectId) {
  return apiRequest(`/api/deployments/projects/${projectId}`);
}

export async function requestDeployment(projectId, provider, technology) {
  return apiRequest(`/api/deployments/projects/${projectId}`, {
    method: "POST",
    body: JSON.stringify({ provider, technology }),
  });
}

export async function getEarnings() {
  return apiRequest("/api/payouts/earnings");
}

export async function addDemoBeneficiary(beneficiary) {
  return apiRequest("/api/payouts/beneficiaries", {
    method: "POST",
    body: JSON.stringify(beneficiary),
  });
}

export async function requestDemoPayout(paymentId, beneficiaryId) {
  return apiRequest("/api/payouts/request", {
    method: "POST",
    body: JSON.stringify({ paymentId, beneficiaryId, confirmDemoMode: true }),
  });
}
