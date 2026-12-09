import { lazy, Suspense, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bell, Briefcase, CheckCircle2, Clock3, LogOut, Plus, RefreshCw,
  Search, ShieldCheck, User, Users, Wallet, Code2, Download,
  ExternalLink, Upload, CloudUpload, Copy, Link2
} from "lucide-react";
import { useReducedMotionSafe } from "./lib/motion";
import {
  acceptProject,
  addMilestone,
  approveMilestone,
  addDemoBeneficiary,
  assignFreelancer,
  cancelProject,
  createProject,
  configureProjectPhases,
  generateWorkspaceCode,
  getEarnings,
  getAvailableProjects,
  getFreelancers,
  getMyProjects,
  getProjectDeployments,
  getNotifications,
  getVscodeStatus,
  markAllNotificationsRead,
  markNotificationRead,
  recordDemoFunding,
  requestDemoPayout,
  requestDeployment,
  reassignProject,
  revokeWorkspaceAccess,
  reviewProjectSubmission,
  reviewPhaseSubmission,
  retryPhasePayment,
  replaceProjectPhases,
  requestMilestoneRevision,
  cleanupTestData,
  submitCompletedProject,
  submitPhaseWork,
  submitMilestone,
  apiFileRequest,
  updateProfile
} from "./api";
import { Modal, useToast } from "./components/ui";

const DashboardInsights = lazy(() => import("./components/DashboardInsights"));

const emptyMilestone = () => ({ title: "", description: "", amount: "", dueDate: "" });
const toDateInput = date => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const emptyPhase = index => {
  const start = new Date();
  start.setDate(start.getDate() + index * 14);
  const deadline = new Date(start);
  deadline.setDate(deadline.getDate() + 13);
  return {
    title: "",
    description: "",
    amount: "",
    startDate: toDateInput(start),
    deadline: toDateInput(deadline),
    expectedDeliverables: "",
    acceptanceCriteria: "",
    referenceFiles: []
  };
};
const phaseAfter = date => {
  const start = new Date(date);
  start.setDate(start.getDate() + 1);
  const deadline = new Date(start);
  deadline.setDate(deadline.getDate() + 13);
  return {
    ...emptyPhase(0),
    startDate: toDateInput(start),
    deadline: toDateInput(deadline)
  };
};
const phaseDefaultsThrough = (previousDeadline, projectDeadline, count) => {
  const firstDay = new Date(previousDeadline);
  firstDay.setDate(firstDay.getDate() + 1);
  firstDay.setHours(0, 0, 0, 0);
  const lastDay = new Date(projectDeadline);
  lastDay.setHours(0, 0, 0, 0);
  const daysAvailable = Math.max(count, Math.floor((lastDay - firstDay) / 86400000) + 1);
  const daysPerPhase = Math.max(1, Math.floor(daysAvailable / count));
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(firstDay);
    start.setDate(start.getDate() + index * daysPerPhase);
    const clampedStart = start > lastDay ? new Date(lastDay) : start;
    const deadline = new Date(firstDay);
    deadline.setDate(deadline.getDate() + (index === count - 1 ? daysAvailable - 1 : (index + 1) * daysPerPhase - 1));
    const clampedDeadline = deadline > lastDay ? new Date(lastDay) : deadline < clampedStart ? new Date(clampedStart) : deadline;
    return {
      ...emptyPhase(index),
      startDate: toDateInput(clampedStart),
      deadline: toDateInput(clampedDeadline)
    };
  });
};
const emptySubmission = () => ({ title: "", description: "", liveUrl: "", githubUrl: "", demoUrl: "", notes: "" });
const emptyPhaseSubmission = () => ({ title: "", description: "", githubUrl: "", liveUrl: "", demoUrl: "", notes: "" });
const workspaceStatusLabel = status => ({
  ACTIVE: "Active",
  EXPIRING_SOON: "Expiring Soon",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
  PROJECT_SUBMITTED: "Project Submitted",
  PROJECT_COMPLETED: "Project Completed",
  NOT_GENERATED: "Not Generated"
}[status] || status.replaceAll("_", " "));

function ProjectCard({ children, className = "" }) {
  const reduceMotion = useReducedMotionSafe();
  return (
    <motion.article
      className={`dashboardProjectCard ${className}`.trim()}
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={reduceMotion ? undefined : { y: -3 }}
      transition={{ duration: reduceMotion ? 0 : .3, ease: "easeOut" }}
    >
      {children}
    </motion.article>
  );
}

function PhaseCard({ children }) {
  const reduceMotion = useReducedMotionSafe();
  return (
    <motion.article
      className="phaseCard"
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : .28, ease: "easeOut" }}
    >
      {children}
    </motion.article>
  );
}

function SecureAttachment({ attachment, image = false, endpoint = "/api/submissions/attachments" }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl;
    apiFileRequest(`${endpoint}/${attachment.id}`)
      .then(blob => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(err => setError(err.message));
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.id]);

  if (error) return <span className="attachmentError">{error}</span>;
  if (image && url) return <a className="screenshotPreview" href={url} target="_blank" rel="noreferrer"><img src={url} alt={attachment.originalName} /><span>{attachment.originalName}</span></a>;
  return <button className="attachmentDownload" disabled={!url} onClick={() => {
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.originalName;
    link.click();
  }}><Download size={14} /> {url ? attachment.originalName : "Loading attachment…"}</button>;
}

export default function Dashboard({ user, onLogout, onUserUpdated }) {
  const notify = useToast();
  const reduceMotion = useReducedMotionSafe();
  const [projects, setProjects] = useState([]);
  const [available, setAvailable] = useState([]);
  const [freelancers, setFreelancers] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [activeView, setActiveView] = useState("overview");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [showCreate, setShowCreate] = useState(false);
  const [milestoneProject, setMilestoneProject] = useState("");
  const [showNotifications, setShowNotifications] = useState(false);
  const [vscodeConnection, setVscodeConnection] = useState({ status: "NOT_CONNECTED" });
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceCodes, setWorkspaceCodes] = useState({});
  const [earnings, setEarnings] = useState(null);
  const [beneficiaryForm, setBeneficiaryForm] = useState({ bankName: "", accountLastFour: "", ifsc: "" });
  const [submissionMilestone, setSubmissionMilestone] = useState("");
  const [submissionForm, setSubmissionForm] = useState(emptySubmission());
  const [submissionFiles, setSubmissionFiles] = useState([]);
  const [phaseSubmissionId, setPhaseSubmissionId] = useState("");
  const [phaseSubmissionForm, setPhaseSubmissionForm] = useState(emptyPhaseSubmission());
  const [phaseSubmissionFiles, setPhaseSubmissionFiles] = useState([]);
  const [phaseConfigProject, setPhaseConfigProject] = useState("");
  const [phaseConfigMode, setPhaseConfigMode] = useState("replace");
  const [phaseConfigForm, setPhaseConfigForm] = useState([]);
  const [deploymentProject, setDeploymentProject] = useState("");
  const [deploymentProvider, setDeploymentProvider] = useState("VERCEL");
  const [deploymentData, setDeploymentData] = useState(null);
  const [deploymentError, setDeploymentError] = useState("");
  const [adminCleanupOpen, setAdminCleanupOpen] = useState(false);
  const [adminCleanupBusy, setAdminCleanupBusy] = useState(false);
  const [adminConfirmation, setAdminConfirmation] = useState("");
  const [adminCleanupError, setAdminCleanupError] = useState("");
  const [adminCleanupResult, setAdminCleanupResult] = useState(null);
  const [assignFreelancerByProject, setAssignFreelancerByProject] = useState({});
  const [assignProjectByFreelancer, setAssignProjectByFreelancer] = useState({});
  const [reviewDialog, setReviewDialog] = useState(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewDialogError, setReviewDialogError] = useState("");
  const [projectForm, setProjectForm] = useState({
    title: "",
    description: "",
    budget: "",
    deadline: "",
    phases: [emptyPhase(0), emptyPhase(1), emptyPhase(2)]
  });
  const [milestoneForm, setMilestoneForm] = useState(emptyMilestone());
  const [profileForm, setProfileForm] = useState({
    name: user.name || "",
    bio: user.bio || "",
    phone: user.phone || "",
    website: user.website || "",
    allowClientEmailVisibility: Boolean(user.allowClientEmailVisibility)
  });

  const isClient = user.role === "CLIENT";
  const unreadCount = notifications.filter(notification => !notification.readAt).length;

  async function loadDashboard(query = search) {
    setLoading(true);
    setError("");
    try {
      const mine = await getMyProjects();
      const noticeResult = await getNotifications();
      setProjects(mine.projects || []);
      setNotifications(noticeResult.notifications || []);
      if (isClient) {
        const people = await getFreelancers(query);
        setFreelancers(people.freelancers || []);
      } else {
        const [open, integration, earningsResult] = await Promise.all([
          getAvailableProjects(query),
          getVscodeStatus(),
          getEarnings()
        ]);
        setAvailable(open.projects || []);
        setVscodeConnection(integration.connection || { status: "NOT_CONNECTED" });
        setWorkspaces(integration.workspaces || []);
        setEarnings(earningsResult);
      }
    } catch (err) {
      setError(err.message || "Unable to load your workspace.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard("");
  }, []);

  const visibleProjects = projects.filter(project =>
    statusFilter === "ALL" || project.status === statusFilter
  );

  async function runAction(action, successText) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(successText);
      if (successText) notify(successText);
      await loadDashboard();
    } catch (err) {
      const msg = err.message || "Unable to complete that action.";
      setError(msg);
      notify(msg, "error");
    } finally {
      setBusy(false);
    }
  }

  function updateProjectField(field, value) {
    setProjectForm(current => ({ ...current, [field]: value }));
  }

  function updateInitialPhase(index, field, value) {
    setProjectForm(current => ({
      ...current,
      phases: current.phases.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item
      )
    }));
  }

  function updateConfiguredPhase(index, field, value) {
    setPhaseConfigForm(current => current.map((phase, phaseIndex) =>
      phaseIndex === index ? { ...phase, [field]: value } : phase
    ));
  }

  async function handleCreateProject(event) {
    event.preventDefault();
    const phases = projectForm.phases.map(item => ({
        ...item,
        amount: Number(item.amount),
        startDate: item.startDate ? new Date(`${item.startDate}T00:00:00.000Z`) : null,
        deadline: item.deadline ? new Date(`${item.deadline}T23:59:59.999Z`) : null
      }));
    if (phases.length < 3) {
      setError("A project must contain at least three phases.");
      return;
    }
    if (phases.some(item => !item.title.trim() || item.description.trim().length < 10 ||
      !item.amount || item.amount <= 0 || !item.startDate || !item.deadline ||
      !item.expectedDeliverables.trim() || !item.acceptanceCriteria.trim())) {
      setError("Complete every phase title, detailed description, positive amount, dates, deliverables and acceptance criteria.");
      return;
    }
    if (phases.some((item, index) => item.deadline < item.startDate ||
      (index > 0 && item.startDate < phases[index - 1].deadline))) {
      setError("Phase dates must be valid and remain in chronological order without overlap.");
      return;
    }
    if (!projectForm.deadline || phases.at(-1).deadline > new Date(`${projectForm.deadline}T23:59:59.999Z`)) {
      setError("Set a project deadline on or after the final phase deadline.");
      return;
    }
    if (phases.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) !==
      Math.round(Number(projectForm.budget) * 100)) {
      setError("The sum of phase allocations must equal the project budget exactly.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await createProject({
        title: projectForm.title,
        description: projectForm.description,
        budget: Number(projectForm.budget),
        deadline: new Date(`${projectForm.deadline}T23:59:59.999Z`),
        phases
      });
      setProjectForm({ title: "", description: "", budget: "", deadline: "", phases: [emptyPhase(0), emptyPhase(1), emptyPhase(2)] });
      setShowCreate(false);
      setMessage("Project created.");
      notify("Project created.");
      await loadDashboard();
    } catch (err) {
      const msg = err.message || "Unable to create project.";
      setError(msg);
      notify(msg, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMilestone(event) {
    event.preventDefault();
    await runAction(async () => {
      await addMilestone(milestoneProject, {
        ...milestoneForm,
        amount: Number(milestoneForm.amount),
        dueDate: milestoneForm.dueDate || null
      });
      setMilestoneProject("");
      setMilestoneForm(emptyMilestone());
    }, "Milestone added.");
  }

  async function handleSaveProfile(event) {
    event.preventDefault();
    await runAction(async () => {
      const { allowClientEmailVisibility, ...commonProfile } = profileForm;
      const result = await updateProfile(isClient
        ? commonProfile
        : { ...commonProfile, allowClientEmailVisibility });
      setProfileForm({
        name: result.user.name,
        bio: result.user.bio || "",
        phone: result.user.phone || "",
        website: result.user.website || "",
        allowClientEmailVisibility: Boolean(result.user.allowClientEmailVisibility)
      });
      onUserUpdated(result.user);
    }, "Profile updated.");
  }

  function closeAdminCleanupDialog() {
    if (adminCleanupBusy) return;
    setAdminCleanupOpen(false);
    setAdminConfirmation("");
    setAdminCleanupError("");
  }

  async function handleAdminCleanup(event) {
    event.preventDefault();
    if (adminConfirmation !== "DELETE ALL TEST DATA") return;
    setAdminCleanupBusy(true);
    setAdminCleanupError("");
    try {
      const result = await cleanupTestData(adminConfirmation);
      setAdminCleanupResult(result);
      setAdminCleanupOpen(false);
      setAdminConfirmation("");
      await loadDashboard();
    } catch (cleanupError) {
      setAdminCleanupError(cleanupError.message || "Unable to clean up development test data.");
    } finally {
      setAdminCleanupBusy(false);
    }
  }

  async function handleSubmission(event, projectId, milestoneId) {
    event.preventDefault();
    await runAction(async () => {
      await submitCompletedProject(projectId, milestoneId, submissionForm, submissionFiles);
      setSubmissionMilestone("");
      setSubmissionForm(emptySubmission());
      setSubmissionFiles([]);
    }, "Completed work submitted. The client can now review the preview.");
  }

  function openReviewDialog(config) {
    setReviewNote("");
    setReviewDialogError("");
    setReviewDialog(config);
  }

  async function submitReviewDialog(event) {
    event.preventDefault();
    if (!reviewDialog) return;
    const trimmed = reviewNote.trim();
    if (reviewDialog.requiresNote && trimmed.length < 3) {
      setReviewDialogError("Enter review feedback with at least 3 characters.");
      return;
    }
    const current = reviewDialog;
    setReviewDialog(null);
    setReviewNote("");
    setReviewDialogError("");
    await current.onConfirm(trimmed);
  }

  async function handleReviewSubmission(submission, action) {
    openReviewDialog({
      title: action === "APPROVE"
        ? "Approve milestone submission"
        : action === "REJECT"
          ? "Reject milestone submission"
          : "Request milestone revision",
      description: action === "APPROVE"
        ? "Approve this milestone? The demo ledger will record an approval and earnings entry. No money will be transferred."
        : action === "REJECT"
          ? "Provide clear feedback explaining why this submission is being rejected."
          : "Describe what needs to be revised before resubmission.",
      requiresNote: action !== "APPROVE",
      confirmLabel: action === "APPROVE" ? "Approve & release" : action === "REJECT" ? "Reject submission" : "Request revision",
      onConfirm: note => runAction(
        () => reviewProjectSubmission(submission.id, action, note),
        action === "APPROVE"
          ? "Submission approved. Demo earnings recorded; no transfer was made."
          : action === "REJECT"
            ? "Submission rejected and the freelancer was notified."
            : "Revision requested and the freelancer was notified."
      )
    });
  }

  async function handlePhaseSubmission(event, projectId, phaseId) {
    event.preventDefault();
    await runAction(async () => {
      await submitPhaseWork(projectId, phaseId, phaseSubmissionForm, phaseSubmissionFiles);
      setPhaseSubmissionId("");
      setPhaseSubmissionForm(emptyPhaseSubmission());
      setPhaseSubmissionFiles([]);
    }, "Phase work submitted. The client can review this version and its attachments.");
  }

  function beginPhaseConfiguration(project) {
    if (project.status === "OPEN") {
      setPhaseConfigMode("replace");
      setPhaseConfigForm((project.phases || []).map(phase => ({
        title: phase.title,
        description: phase.description,
        amount: String(phase.amount),
        startDate: toDateInput(new Date(phase.startDate)),
        deadline: toDateInput(new Date(phase.deadline)),
        expectedDeliverables: phase.expectedDeliverables,
        acceptanceCriteria: phase.acceptanceCriteria,
        referenceFiles: phase.referenceFiles ? JSON.parse(phase.referenceFiles) : []
      })));
    } else {
      setPhaseConfigMode("append");
      const last = project.phases?.at(-1);
      const count = Math.max(2, 3 - (project.phases || []).length);
      setPhaseConfigForm(phaseDefaultsThrough(
        last ? new Date(last.deadline) : new Date(),
        project.deadline ? new Date(project.deadline) : new Date(Date.now() + count * 14 * 86400000),
        count
      ));
    }
    setPhaseConfigProject(project.id);
  }

  async function handlePhaseConfiguration(event, project) {
    event.preventDefault();
    const phases = phaseConfigForm.map(phase => ({
      ...phase,
      amount: Number(phase.amount),
      startDate: new Date(`${phase.startDate}T00:00:00.000Z`),
      deadline: new Date(`${phase.deadline}T23:59:59.999Z`)
    }));
    const expected = phaseConfigMode === "append"
      ? project.budget - (project.phases || []).reduce((sum, phase) => sum + phase.amount, 0)
      : project.budget;
    if (phases.length < (phaseConfigMode === "append" ? Math.max(2, 3 - (project.phases || []).length) : 3)) {
      setError("The complete project must have at least three phases.");
      return;
    }
    if (phases.some((phase, index) => !phase.title.trim() || phase.description.trim().length < 10 ||
      !phase.amount || phase.amount <= 0 || !phase.expectedDeliverables.trim() ||
      !phase.acceptanceCriteria.trim() || phase.deadline < phase.startDate ||
      (index > 0 && phase.startDate <= phases[index - 1].deadline))) {
      setError("Complete all required phase details and use valid, sequential dates.");
      return;
    }
    if (project.deadline && phases.at(-1).deadline.toISOString().slice(0, 10) >
      new Date(project.deadline).toISOString().slice(0, 10)) {
      setError("The final phase deadline must be on or before the project deadline.");
      return;
    }
    if (phases.reduce((sum, phase) => sum + Math.round(phase.amount * 100), 0) !== Math.round(expected * 100)) {
      setError(`Phase allocations must equal ${money(expected)} exactly.`);
      return;
    }
    await runAction(async () => {
      if (phaseConfigMode === "append") await configureProjectPhases(project.id, phases);
      else await replaceProjectPhases(project.id, phases);
      setPhaseConfigProject("");
      setPhaseConfigForm([]);
    }, "Project phase plan saved.");
  }

  async function handlePhaseReview(projectId, phase, submission, action) {
    openReviewDialog({
      title: action === "APPROVE"
        ? `Approve Phase ${phase.phaseNumber}`
        : action === "REJECT"
          ? `Reject Phase ${phase.phaseNumber} submission`
          : `Request revision for Phase ${phase.phaseNumber}`,
      description: action === "APPROVE"
        ? "Approve this phase and record its demo payment release? No real money is held or transferred."
        : action === "REJECT"
          ? "Explain why this phase submission is being rejected."
          : "Describe what must be revised before the freelancer resubmits.",
      requiresNote: action !== "APPROVE",
      confirmLabel: action === "APPROVE" ? "Approve & release" : action === "REJECT" ? "Reject submission" : "Request revision",
      onConfirm: note => runAction(
        async () => {
          const result = await reviewPhaseSubmission(projectId, phase.id, submission.id, action, note);
          if (result.status === "PAYMENT_FAILED") throw new Error(result.message);
        },
        action === "APPROVE"
          ? "Phase approved. Its demo release was recorded once; no real payment was transferred."
          : action === "REJECT"
            ? "Submission rejected and the freelancer was notified."
            : "Revision requested and the freelancer was notified."
      )
    });
  }

  async function handleAssignFreelancer(projectId, freelancerId) {
    if (!freelancerId) {
      setError("Select a freelancer before assigning.");
      return;
    }
    await runAction(async () => {
      await assignFreelancer(projectId, freelancerId);
      setAssignFreelancerByProject(current => ({ ...current, [projectId]: "" }));
      setAssignProjectByFreelancer(current => ({ ...current, [freelancerId]: "" }));
    }, "Freelancer assigned to the project.");
  }

  async function handleAcceptProject(projectId) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await acceptProject(projectId);
      setWorkspaceCodes(current => ({ ...current, [projectId]: result.workspaceCode }));
      const msg = "Project accepted. Your project-specific workspace code is ready to copy.";
      setMessage(msg);
      notify(msg);
      await loadDashboard();
    } catch (err) {
      const msg = err.message || "Unable to accept this project.";
      setError(msg);
      notify(msg, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateWorkspaceCode(projectId) {
    await runAction(async () => {
      const result = await generateWorkspaceCode(projectId);
      setWorkspaceCodes(current => ({ ...current, [projectId]: result.pairingCode }));
    }, "New eight-day project code generated. Copy it now; the server stores only its hash.");
  }

  async function handleRevokeWorkspace(projectId) {
    if (!window.confirm("Revoke every connector authorization for this project? Connected editors will need a replacement code to reconnect.")) return;
    await runAction(() => revokeWorkspaceAccess(projectId), "Project workspace access revoked.");
  }

  async function handleReassignProject(projectId) {
    if (!window.confirm("Reopen this project for another freelancer? The current freelancer will lose workspace access. This is available only before funding or milestone work starts.")) return;
    await runAction(() => reassignProject(projectId), "Project reopened. A new freelancer will receive a new project-specific code when they accept.");
  }

  async function handleCancelProject(projectId) {
    if (!window.confirm("Cancel this project and immediately revoke all connected workspace authorizations?")) return;
    await runAction(() => cancelProject(projectId), "Project cancelled and workspace access revoked.");
  }

  async function copyWorkspaceCode(code) {
    try {
      await navigator.clipboard.writeText(code);
      setMessage("Project code copied to clipboard.");
      setError("");
    } catch (err) {
      setError(`Unable to copy the code: ${err.message}`);
    }
  }

  async function handleDemoBeneficiary(event) {
    event.preventDefault();
    await runAction(async () => {
      await addDemoBeneficiary(beneficiaryForm);
      setBeneficiaryForm({ bankName: "", accountLastFour: "", ifsc: "" });
    }, "Masked bank details saved for demo display only.");
  }

  async function handleDemoPayout(paymentId, beneficiaryId) {
    if (!window.confirm("Record a DEMO payout request? This will reserve this demo earning, but will not contact a bank or transfer money.")) return;
    await runAction(() => requestDemoPayout(paymentId, beneficiaryId), "Demo payout request recorded. No bank transfer was initiated.");
  }

  async function showDeploymentHistory(projectId) {
    setDeploymentProject(projectId);
    try {
      const result = await getProjectDeployments(projectId);
      setDeploymentData(result);
      setDeploymentError("");
    } catch (err) {
      setDeploymentError(err.message || "Unable to load deployment history.");
    }
  }

  async function handleDeployment(projectId, technology) {
    setBusy(true);
    setDeploymentError("");
    try {
      const result = await requestDeployment(projectId, deploymentProvider, technology);
      setDeploymentData(current => ({ ...current, deployments: [result.deployment, ...(current?.deployments || [])] }));
      setDeploymentError(result.message || "Provider setup is required. No deployment was attempted.");
    } catch (err) {
      setDeploymentError(err.message || "Unable to prepare deployment.");
    } finally {
      setBusy(false);
    }
  }

  async function handleNotificationRead(notification) {
    if (notification.readAt) return;
    try {
      await markNotificationRead(notification.id);
      setNotifications(current => current.map(item =>
        item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item
      ));
    } catch (err) {
      setError(err.message || "Unable to update notification.");
    }
  }

  async function handleMarkAllRead() {
    try {
      await markAllNotificationsRead();
      setNotifications(current => current.map(item => ({ ...item, readAt: item.readAt || new Date().toISOString() })));
    } catch (err) {
      setError(err.message || "Unable to update notifications.");
    }
  }

  function money(amount) {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 2
    }).format(amount || 0);
  }

  function dateLabel(date) {
    return date ? new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "No deadline";
  }

  function statusLabel(status) {
    return status.replaceAll("_", " ");
  }

  async function searchSubmit(event) {
    event.preventDefault();
    await loadDashboard(search.trim());
  }

  return (
    <div className="dashboardPage" data-role={user.role}>
      <header className="dashboardNav">
        <a className="logo" href="/" onClick={event => event.preventDefault()}>
          <b><ShieldCheck /></b>paypact<span>.</span>
        </a>
        <nav className="workspaceNav" aria-label="Workspace navigation">
          {[
            ["overview", "Overview"],
            [isClient ? "projects" : "discover", isClient ? "Projects" : "Find work"],
            [isClient ? "people" : "projects", isClient ? "Freelancers" : "My projects"],
            ...(!isClient ? [["vscode", "Universal Workspace"], ["deploy", "Deploy"], ["earnings", "Earnings"]] : []),
            ["profile", "Profile"],
            ...(user.isAdmin ? [["admin-tools", "Admin Tools"]] : [])
          ].map(([view, label]) => (
            <button key={view} className={activeView === view ? "active" : ""} aria-current={activeView === view ? "page" : undefined} onClick={() => setActiveView(view)}>
              {activeView === view && <motion.span className="pp-dashboard-tab-indicator" layoutId={reduceMotion ? undefined : "pp-dashboard-tab-indicator"} transition={{ duration: reduceMotion ? 0 : .2 }} />}
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="dashboardUser">
          <button className="notificationToggle" aria-label={`Notifications, ${unreadCount} unread`} aria-expanded={showNotifications} aria-controls="notification-panel" onClick={() => setShowNotifications(!showNotifications)}>
            <Bell size={17} />{unreadCount > 0 && <b>{unreadCount}</b>}
          </button>
          <span><User size={16} /> {user.name}</span>
          <button className="login" onClick={onLogout}><LogOut size={15} /> Log out</button>
          <AnimatePresence>
          {showNotifications && (
            <motion.div
              id="notification-panel"
              className="notificationPanel"
              role="region"
              aria-label="Notifications"
              initial={reduceMotion ? false : { opacity: 0, y: -7 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -5 }}
              transition={{ duration: reduceMotion ? 0 : .18 }}
            >
              <div className="notificationPanelHead">
                <strong>Notifications</strong>
                {unreadCount > 0 && <button onClick={handleMarkAllRead}>Mark all read</button>}
              </div>
              {notifications.length === 0 ? <p className="muted">You are all caught up.</p> : notifications.map(notification => (
                <button
                  key={notification.id}
                  className={`notificationItem ${notification.readAt ? "" : "unread"}`}
                  onClick={() => handleNotificationRead(notification)}
                >
                  <strong>{notification.title}</strong>
                  <span>{notification.message}</span>
                  <small>{dateLabel(notification.createdAt)}</small>
                </button>
              ))}
            </motion.div>
          )}
          </AnimatePresence>
        </div>
      </header>

      <main className="dashboardMain">
        <div className="dashboardWelcome">
          <div>
            <small className="authEyebrow">{isClient ? "CLIENT WORKSPACE" : "FREELANCER WORKSPACE"}</small>
            <h1>Welcome back, {user.name}.</h1>
            <p>{isClient ? "Keep every agreement and milestone moving." : "Discover work and keep your deliveries on track."}</p>
          </div>
          <button className="refreshButton" disabled={loading} onClick={() => loadDashboard()}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>

        <div className="demoNotice">
          <ShieldCheck size={18} />
          <div><strong>Demo payment mode</strong><span>PayPact does not hold or transfer real money. Funding and releases below are sample records only.</span></div>
        </div>
        {error && <div className="dashboardAlert errorAlert" role="alert">{error}</div>}
        {message && <div className="dashboardAlert successAlert" role="status">{message}</div>}

        <Suspense fallback={<div className="pp-dashboard-insights-fallback" role="status">Loading workspace analytics…</div>}>
          <DashboardInsights
            projects={projects}
            isClient={isClient}
            earnings={earnings}
            loading={loading}
            showChart={activeView === "overview"}
          />
        </Suspense>

        {activeView === "overview" && (
          <>
            <section className="dashboardSection">
              <div className="dashboardSectionHead">
                <div><small>WORKSPACE SNAPSHOT</small><h2>{isClient ? "Project activity" : "Your current work"}</h2></div>
                {isClient && <button className="primary" onClick={() => { setActiveView("projects"); setShowCreate(true); }}><Plus size={16} /> Create Project Phases</button>}
              </div>
              {loading ? <p className="muted">Loading your workspace…</p> : projects.length === 0 ? (
                <div className="dashboardEmpty"><Briefcase size={30} /><h3>{isClient ? "Start with a project" : "No active assignments yet"}</h3><p>{isClient ? "Create a scope and add milestone values to invite freelancers." : "Browse open projects to find your next collaboration."}</p><button className="primary" onClick={() => setActiveView(isClient ? "projects" : "discover")}>{isClient ? "Create a project" : "Browse projects"}</button></div>
              ) : <div className="dashboardProjectGrid">{projects.slice(0, 3).map(project => renderProject(project))}</div>}
            </section>
            {!isClient && <section className="dashboardSection">
              <div className="dashboardSectionHead"><div><small>NEW OPPORTUNITIES</small><h2>Projects that need a freelancer</h2></div><button className="secondaryAction" onClick={() => setActiveView("discover")}>Browse all</button></div>
              {available.length ? <div className="dashboardProjectGrid">{available.slice(0, 3).map(project => renderAvailable(project))}</div> : <div className="dashboardEmpty"><Briefcase size={28} /><h3>No matching projects yet</h3><p>Try a different search or check back later.</p></div>}
            </section>}
          </>
        )}

        {(activeView === "projects" || activeView === "discover") && (
          <section className="dashboardSection">
            <div className="dashboardSectionHead">
              <div><small>{activeView === "discover" ? "OPEN OPPORTUNITIES" : "PROJECT MANAGEMENT"}</small><h2>{activeView === "discover" ? "Browse projects" : isClient ? "Your projects" : "Assigned projects"}</h2></div>
              {activeView === "projects" && isClient && <button className="primary" onClick={() => setShowCreate(!showCreate)}><Plus size={16} /> {showCreate ? "Close form" : "Create Project Phases"}</button>}
            </div>
            {activeView === "discover" && (
              <form className="searchBar" onSubmit={searchSubmit}><Search size={17} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search project titles and descriptions" aria-label="Search projects" /><button className="secondaryAction">Search</button></form>
            )}
            {activeView === "projects" && <div className="filterBar"><label htmlFor="project-status">Status</label><select id="project-status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="ALL">All projects</option><option value="OPEN">Open</option><option value="IN_PROGRESS">In progress</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option></select></div>}
            {showCreate && activeView === "projects" && isClient && (
              <form className="dashboardForm" onSubmit={handleCreateProject}>
                <h3>Create a project</h3>
                <label>Project title</label><input value={projectForm.title} onChange={event => updateProjectField("title", event.target.value)} minLength={3} maxLength={160} placeholder="e.g. Website redesign" required />
                <label>Project description</label><textarea value={projectForm.description} onChange={event => updateProjectField("description", event.target.value)} minLength={10} maxLength={10000} placeholder="Describe the scope, outcomes and expectations" required />
                <div className="formTwoCol"><div><label>Budget (₹)</label><input type="number" min="1" step="0.01" value={projectForm.budget} onChange={event => updateProjectField("budget", event.target.value)} required /></div><div><label>Project deadline</label><input type="date" value={projectForm.deadline} onChange={event => updateProjectField("deadline", event.target.value)} required /></div></div>
                <div className="formSubhead"><strong>Project phases</strong><button type="button" className="textButton" onClick={() => updateProjectField("phases", [...projectForm.phases, emptyPhase(projectForm.phases.length)])}>+ Add phase</button></div>
                {projectForm.phases.map((item, index) => <div className="milestoneDraft phaseDraft" key={`phase-draft-${index}`}>
                  <div className="formTwoCol"><div><label>Phase {index + 1} title</label><input value={item.title} onChange={event => updateInitialPhase(index, "title", event.target.value)} minLength={3} maxLength={160} placeholder="e.g. Frontend development" required /></div><div><label>Allocated amount (₹)</label><input type="number" min="0.01" step="0.01" value={item.amount} onChange={event => updateInitialPhase(index, "amount", event.target.value)} placeholder="0.00" required /></div></div>
                  <label>Detailed phase description</label><textarea value={item.description} onChange={event => updateInitialPhase(index, "description", event.target.value)} minLength={10} maxLength={5000} placeholder="Describe this phase's scope and tasks" required />
                  <div className="formTwoCol"><div><label>Start date</label><input type="date" value={item.startDate} onChange={event => updateInitialPhase(index, "startDate", event.target.value)} required /></div><div><label>Deadline</label><input type="date" value={item.deadline} onChange={event => updateInitialPhase(index, "deadline", event.target.value)} required /></div></div>
                  <div className="formTwoCol"><div><label>Expected deliverables</label><textarea value={item.expectedDeliverables} onChange={event => updateInitialPhase(index, "expectedDeliverables", event.target.value)} minLength={3} maxLength={5000} required /></div><div><label>Acceptance criteria</label><textarea value={item.acceptanceCriteria} onChange={event => updateInitialPhase(index, "acceptanceCriteria", event.target.value)} minLength={3} maxLength={5000} required /></div></div>
                  <label>Reference links (optional, one HTTPS URL per line)</label><textarea value={item.referenceFiles.join("\n")} onChange={event => updateInitialPhase(index, "referenceFiles", event.target.value.split("\n").map(value => value.trim()).filter(Boolean))} placeholder="https://example.com/design-reference" />
                  {projectForm.phases.length > 3 && <button type="button" className="textButton removeDraft" onClick={() => updateProjectField("phases", projectForm.phases.filter((_, itemIndex) => itemIndex !== index))}>Remove phase</button>}
                </div>)}
                <p className="formHint">Phase allocations: <strong>{money(projectForm.phases.reduce((sum, item) => sum + (Number(item.amount) || 0), 0))}</strong> of <strong>{money(Number(projectForm.budget) || 0)}</strong>. At least three phases are required and their amounts must equal the project budget.</p>
                <button className="primary" disabled={busy}>{busy ? "Creating…" : "Create project with phases"}</button>
              </form>
            )}
            {loading ? <p className="muted">Loading projects…</p> : activeView === "discover" ? (
              available.length ? <div className="dashboardProjectGrid">{available.map(project => renderAvailable(project))}</div> : <div className="dashboardEmpty"><Briefcase size={30} /><h3>No open projects found</h3><p>New projects will show here when clients post them.</p></div>
            ) : visibleProjects.length ? <div className="dashboardProjectGrid">{visibleProjects.map(project => renderProject(project))}</div> : <div className="dashboardEmpty"><Briefcase size={30} /><h3>No projects in this view</h3><p>{isClient ? "Create a project or change the status filter." : "Accept an open project to see your assignments here."}</p></div>}
          </section>
        )}

        {activeView === "people" && isClient && (() => {
          const openProjects = projects.filter(item => item.status === "OPEN" && !item.freelancerId);
          return (
          <section className="dashboardSection">
            <div className="dashboardSectionHead"><div><small>FREELANCER DIRECTORY</small><h2>Find the right collaborator</h2></div></div>
            <form className="searchBar" onSubmit={searchSubmit}><Search size={17} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search names, skills, titles and profiles" aria-label="Search freelancers" /><button className="secondaryAction">Search</button></form>
            {loading ? <p className="muted">Loading freelancers…</p> : freelancers.length ? <div className="dashboardProjectGrid">{freelancers.map(person => {
              const selectedProjectId = assignProjectByFreelancer[person.id] || (openProjects[0]?.id || "");
              return <ProjectCard className="personCard" key={person.id}>
                <span className="projectStatus statusOPEN">FREELANCER</span>
                <h3>{person.name}</h3>
                {person.professionalTitle && <p className="formHint">{person.professionalTitle}{person.experienceLevel ? ` · ${person.experienceLevel}` : ""}{person.location ? ` · ${person.location}` : ""}</p>}
                {person.email && <p className="freelancerEmail">Registered email: <a href={`mailto:${person.email}`}>{person.email}</a></p>}
                <p>{person.bio || "Profile not completed yet."}</p>
                {person.skills?.length > 0 && <div className="availableMilestones">{person.skills.slice(0, 6).map(skill => <span key={skill}>{skill}</span>)}</div>}
                <div className="projectCardMeta"><span><Briefcase size={15} /> {person.assignedProjectCount} assigned or completed</span></div>
                {person.portfolioUrl && <a className="personLink" href={person.portfolioUrl} target="_blank" rel="noreferrer">View portfolio ↗</a>}
                {openProjects.length > 0 && (
                  <div className="assignControls">
                    <select
                      aria-label={`Select project for ${person.name}`}
                      value={selectedProjectId}
                      onChange={event => setAssignProjectByFreelancer(current => ({ ...current, [person.id]: event.target.value }))}
                    >
                      {openProjects.map(proj => <option key={proj.id} value={proj.id}>{proj.title}</option>)}
                    </select>
                    <button
                      type="button"
                      className="secondaryAction"
                      disabled={busy || !selectedProjectId}
                      onClick={() => handleAssignFreelancer(selectedProjectId, person.id)}
                    >
                      Assign to project
                    </button>
                  </div>
                )}
              </ProjectCard>;
            })}</div> : <div className="dashboardEmpty"><Users size={30} /><h3>No freelancers found</h3><p>Try a different search.</p></div>}
          </section>
          );
        })()}

        {activeView === "admin-tools" && user.isAdmin && (
          <section className="dashboardSection adminToolsSection">
            <div className="dashboardSectionHead">
              <div><small>AUTHORIZED ADMIN</small><h2>Admin Tools</h2></div>
              <ShieldCheck size={19} />
            </div>
            <div className="adminCleanupWarning">
              <strong>Development database cleanup</strong>
              <p>All non-admin accounts in this development database are treated as test accounts. Eligible accounts and projects are permanently removed. Projects or accounts connected to payment, payout, or other protected records are preserved.</p>
              {!user.adminCleanupEnabled && <p className="formHint">Cleanup is unavailable unless the backend runs with NODE_ENV=development and ADMIN_TEST_CLEANUP_ENABLED=true.</p>}
            </div>
            <button
              type="button"
              className="adminCleanupButton"
              disabled={!user.adminCleanupEnabled || adminCleanupBusy}
              onClick={() => {
                setAdminCleanupError("");
                setAdminCleanupOpen(true);
              }}
            >
              Delete All Test Accounts &amp; Projects
            </button>
            {adminCleanupError && <div className="dashboardAlert errorAlert" role="alert">{adminCleanupError}</div>}
            {adminCleanupResult && (
              <div className="adminCleanupResult" role="status">
                <strong>Deleted {adminCleanupResult.deletedAccountCount} account(s) and {adminCleanupResult.deletedProjectCount} project(s).</strong>
                {(adminCleanupResult.preservedAccountCount > 0 || adminCleanupResult.preservedProjectCount > 0) && (
                  <p>Preserved {adminCleanupResult.preservedAccountCount} account(s) and {adminCleanupResult.preservedProjectCount} project(s) to protect payment, payout, or linked records.</p>
                )}
              </div>
            )}
          </section>
        )}

        {activeView === "profile" && (
          <section className="dashboardSection profileSection">
            <div className="dashboardSectionHead"><div><small>ACCOUNT SETTINGS</small><h2>Your profile</h2></div></div>
            <form className="dashboardForm" onSubmit={handleSaveProfile}>
              <label>Full name</label><input value={profileForm.name} onChange={event => setProfileForm({ ...profileForm, name: event.target.value })} minLength={2} maxLength={100} required />
              <label>Email address</label><input value={user.email} disabled />
              {!isClient && (
                <>
                  <label className="emailVisibilityToggle" htmlFor="client-email-visibility">
                    <input
                      id="client-email-visibility"
                      type="checkbox"
                      checked={profileForm.allowClientEmailVisibility}
                      onChange={event => setProfileForm({ ...profileForm, allowClientEmailVisibility: event.target.checked })}
                    />
                    <span>Allow clients to view my registered email</span>
                  </label>
                  <p className="formHint">When enabled, your registered email is shown to authenticated clients in the Freelancer Directory.</p>
                </>
              )}
              <label>About you</label><textarea value={profileForm.bio} onChange={event => setProfileForm({ ...profileForm, bio: event.target.value })} maxLength={1000} placeholder="Share a short professional introduction" />
              <div className="formTwoCol"><div><label>Phone</label><input value={profileForm.phone} onChange={event => setProfileForm({ ...profileForm, phone: event.target.value })} maxLength={40} /></div><div><label>Website / portfolio URL</label><input type="url" value={profileForm.website} onChange={event => setProfileForm({ ...profileForm, website: event.target.value })} placeholder="https://example.com" /></div></div>
              <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>
            </form>
          </section>
        )}

        {activeView === "vscode" && !isClient && (
          <section className="dashboardSection">
            <div className="dashboardSectionHead"><div><small>LOCAL DEVELOPMENT</small><h2>Universal Workspace Access</h2></div><span className={`connectionBadge connection${vscodeConnection.status}`}>{vscodeConnection.status === "CONNECTED" ? "VS Code connected" : "VS Code not connected"}</span></div>
            <div className="integrationNotice"><Code2 /><div><strong>Connect once and continue working on your project across supported coding applications until the project access expires.</strong><p>Visual Studio Code is currently supported through the PayPact extension. Other editors are not yet integrated. Only a folder you explicitly select in the extension is associated with a project; PayPact receives filtered filenames and metadata, not source contents or the folder's absolute path.</p></div></div>
            <div className="integrationCard">
              <h3>VS Code setup</h3>
              <ol className="integrationSteps"><li>Install the PayPact extension using the instructions in <code>PayPact_Starter/vscode-extension/README.md</code>.</li><li>Copy the code for an active project below, then run <b>PayPact: Connect Account</b> in VS Code and sign in as the assigned freelancer.</li><li>Select the local folder for that project. The connector keeps its project-scoped authorization in VS Code SecretStorage and rotates it securely.</li></ol>
            </div>
            {loading ? <p className="muted">Loading project access…</p> : workspaces.length ? <div className="workspaceAccessList">{workspaces.map(workspace => {
              const { project, code } = workspace;
              const currentCode = workspaceCodes[project.id];
              const remainingMs = code.expiresAt ? new Date(code.expiresAt).getTime() - Date.now() : 0;
              const countdown = remainingMs > 0
                ? `${Math.floor(remainingMs / 86400000)}d ${Math.floor((remainingMs % 86400000) / 3600000)}h remaining`
                : "Expired";
              const canRevoke = ["ACTIVE", "EXPIRING_SOON"].includes(code.status);
              return <article className="integrationCard workspaceAccessCard" key={project.id}>
                <div className="connectionSummary"><div><span className={`connectionBadge connection${code.status}`}>{workspaceStatusLabel(code.status)}</span><h3>{project.title}</h3></div>{canRevoke && <button className="secondaryAction" disabled={busy} onClick={() => handleRevokeWorkspace(project.id)}>Revoke Access</button>}</div>
                <p className="formHint">Project-specific code · valid for eight days · usable once for initial pairing.</p>
                {currentCode ? <div className="pairingCode"><code>{currentCode}</code><button className="secondaryAction" onClick={() => copyWorkspaceCode(currentCode)}><Copy size={14} /> Copy Code</button></div>
                  : code.status === "ACTIVE" || code.status === "EXPIRING_SOON"
                    ? <p className="workspaceCodeUnavailable">The code is shown only when first issued and cannot be recovered because PayPact stores only its hash.</p>
                    : null}
                <div className="workspaceDetails">
                  <div><small>CODE GENERATED</small><strong>{code.createdAt ? new Date(code.createdAt).toLocaleString() : "Not generated"}</strong></div>
                  <div><small>CODE EXPIRES</small><strong>{code.expiresAt ? `${new Date(code.expiresAt).toLocaleString()} · ${countdown}` : "—"}</strong></div>
                  <div><small>CONNECTED EDITOR</small><strong>{workspace.connectedEditor || "Not connected"}</strong></div>
                  <div><small>SELECTED FOLDER</small><strong>{workspace.folderName || "No folder selected"}</strong></div>
                  <div><small>LAST CONNECTION</small><strong>{workspace.lastConnectionAt ? new Date(workspace.lastConnectionAt).toLocaleString() : "Not connected"}</strong></div>
                  <div><small>LAST SYNCHRONIZATION</small><strong>{workspace.lastSyncAt ? new Date(workspace.lastSyncAt).toLocaleString() : "Not synced"}</strong></div>
                </div>
                {code.status === "EXPIRED" && <p className="workspaceCodeUnavailable">Your eight-day workspace access code has expired. Generate a new code if the project is still active and eligible.</p>}
                {code.canGenerateReplacement && <button className="primary" disabled={busy} onClick={() => handleGenerateWorkspaceCode(project.id)}>{code.status === "NOT_GENERATED" ? "Generate project code" : "Generate replacement code"}</button>}
                {workspace.connections?.some(connection => connection.status === "PENDING") && <p className="formHint">Code redeemed. Finish connecting by selecting the project folder in VS Code.</p>}
                {workspace.connections?.some(connection => connection.status === "CONNECTED") && <span className="connectedLabel"><CheckCircle2 size={15} /> Connected</span>}
                {["PROJECT_SUBMITTED", "PROJECT_COMPLETED"].includes(code.status) && <p className="formHint">Workspace authorization is expired because project delivery has been submitted or completed.</p>}
              </article>;
            })}</div> : <div className="dashboardEmpty"><Code2 size={30} /><h3>No assigned projects yet</h3><p>Accept an open project to generate its unique eight-day workspace code.</p></div>}
          </section>
        )}

        {activeView === "deploy" && !isClient && (
          <section className="dashboardSection">
            <div className="dashboardSectionHead"><div><small>HOSTING PROVIDER SETUP</small><h2>Deploy Project – Make Your Website Live</h2></div></div>
            <div className="demoNotice deploymentNotice"><CloudUpload /><div><strong>Automated deployment is not enabled</strong><span>PayPact has no provider deployment adapter configured. This page never uploads files, runs browser-supplied commands, or claims a deployment succeeded.</span></div></div>
            <div className="deploymentConfig">
              <label>Assigned project</label>
              <select value={deploymentProject} onChange={event => showDeploymentHistory(event.target.value)}><option value="">Select an assigned project</option>{projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}</select>
              <label>Provider</label><select value={deploymentProvider} onChange={event => setDeploymentProvider(event.target.value)}><option value="VERCEL">Vercel</option><option value="NETLIFY">Netlify</option></select>
              <p className="formHint">Technology is detected by the authorized VS Code extension. It excludes dependencies and environment files from metadata sync. Provider credentials alone do not enable deployment; a reviewed provider adapter and isolated build pipeline are also required.</p>
              <button className="primary" disabled={!deploymentProject || busy || vscodeConnection.projectId !== deploymentProject} onClick={() => handleDeployment(deploymentProject, vscodeConnection.technology || "Unknown")}>Check deployment setup</button>
              {deploymentProject && vscodeConnection.projectId !== deploymentProject && <p className="errorInline">Import and link this exact project in VS Code first.</p>}
            </div>
            {deploymentError && <div className="dashboardAlert errorAlert">{deploymentError}</div>}
            {deploymentData?.providerConfiguration && <div className="providerSetup"><strong>Provider configuration check</strong><span>Vercel token: {deploymentData.providerConfiguration.vercel ? "present, adapter unavailable" : "not configured"}</span><span>Netlify token: {deploymentData.providerConfiguration.netlify ? "present, adapter unavailable" : "not configured"}</span></div>}
            {deploymentData?.deployments?.length > 0 && <div className="deploymentHistory"><h3>Deployment history (no deployments have been made)</h3>{deploymentData.deployments.map(deployment => <article key={deployment.id}><div><strong>{deployment.provider} · {deployment.status.replaceAll("_", " ")}</strong><small>{dateLabel(deployment.createdAt)} · {deployment.logSummary}</small></div><details><summary>View setup log</summary>{deployment.logs.map(log => <p key={log.id}><b>{log.stage}:</b> {log.message}</p>)}</details></article>)}</div>}
          </section>
        )}

        {activeView === "earnings" && !isClient && (
          <section className="dashboardSection">
            <div className="dashboardSectionHead"><div><small>FREELANCER PAYOUTS</small><h2>Earnings & withdrawals</h2></div><span className="connectionBadge">DEMO PAYOUT MODE</span></div>
            <div className="demoNotice"><Wallet /><div><strong>No real bank payout is available</strong><span>Approved milestones add a demo earnings entry. Withdrawal requests are recorded as NOT CONFIGURED and never sent to a bank.</span></div></div>
            <div className="earningsGrid">
              <div><small>TOTAL EARNINGS</small><strong>{money(earnings?.totals.totalEarnings || 0)}</strong></div>
              <div><small>AVAILABLE BALANCE</small><strong>{money(earnings?.totals.availableBalance || 0)}</strong></div>
              <div><small>PENDING APPROVAL</small><strong>{money(earnings?.totals.pendingApproval || 0)}</strong></div>
              <div><small>WITHDRAWN</small><strong>{money(earnings?.totals.withdrawnAmount || 0)}</strong></div>
            </div>
            <div className="earningsSubhead"><div><h3>Bank account display</h3><p>Only bank name, IFSC and last four digits are retained. The demo beneficiary is not verified for payouts.</p></div></div>
            <form className="dashboardForm beneficiaryForm" onSubmit={handleDemoBeneficiary}>
              <div className="formTwoCol"><div><label>Bank name</label><input value={beneficiaryForm.bankName} onChange={event => setBeneficiaryForm({ ...beneficiaryForm, bankName: event.target.value })} maxLength={100} required /></div><div><label>IFSC code</label><input value={beneficiaryForm.ifsc} onChange={event => setBeneficiaryForm({ ...beneficiaryForm, ifsc: event.target.value.toUpperCase() })} maxLength={11} placeholder="ABCD0123456" required /></div></div>
              <label>Last four digits only (do not enter a full account number)</label><input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={beneficiaryForm.accountLastFour} onChange={event => setBeneficiaryForm({ ...beneficiaryForm, accountLastFour: event.target.value.replace(/\D/g, "").slice(0, 4) })} required />
              <button className="primary" disabled={busy}>Save masked demo details</button>
            </form>
            {earnings?.beneficiaries?.map(beneficiary => <div className="beneficiaryRow" key={beneficiary.id}><span>{beneficiary.bankName} · •••• {beneficiary.accountLastFour} · {beneficiary.ifsc}</span><b>{beneficiary.verificationStatus.replaceAll("_", " ")}</b></div>)}
            <div className="earningsSubhead"><div><h3>Transaction history</h3></div></div>
            {loading ? <p className="muted">Loading payment ledger…</p> : earnings?.payments?.length ? <div className="transactionTable"><div className="transactionHeader"><span>Project / milestone</span><span>Gross / fee</span><span>Net</span><span>Status</span><span>Action</span></div>{earnings.payments.map(payment => <div className="transactionRow" key={payment.id}><span><b>{payment.project.title}</b><small>{payment.milestone?.title || "Phase"} · {dateLabel(payment.createdAt)}</small></span><span>{money(payment.grossAmount)}<small>2% fee {money(payment.platformFee)}</small></span><span>{money(payment.netAmount)}</span><span>{payment.status.replaceAll("_", " ")}</span><span>{payment.kind === "PHASE" ? <small>DEMO RELEASED · phase</small> : payment.status === "AVAILABLE" && earnings.beneficiaries.length > 0 ? <button className="smallAction" onClick={() => handleDemoPayout(payment.id, earnings.beneficiaries[0].id)}>Transfer to Bank Account</button> : payment.payout ? <small>{payment.payout.status.replaceAll("_", " ")} · no transfer</small> : <small>—</small>}</span></div>)}</div> : <div className="dashboardEmpty"><Wallet size={28} /><h3>No approved milestone earnings yet</h3><p>Approved milestones will add their net amounts here as demo ledger records.</p></div>}
            {earnings?.payouts?.length > 0 && <div className="deploymentHistory"><h3>Payout requests</h3>{earnings.payouts.map(payout => <article key={payout.id}><div><strong>{money(payout.amount)} · {payout.status.replaceAll("_", " ")}</strong><small>{payout.message}</small></div><span>{payout.beneficiary.bankName} · •••• {payout.beneficiary.accountLastFour}</span></article>)}</div>}
          </section>
        )}

        <p className="dashboardDisclaimer">Demo ledger only · No real funds are held or transferred. Payment gateway integration is not configured.</p>
      </main>
      <Modal open={Boolean(reviewDialog)} onClose={() => !busy && setReviewDialog(null)} title={reviewDialog?.title || "Review submission"}>
        <form className="dashboardForm" onSubmit={submitReviewDialog}>
          <p className="formHint">{reviewDialog?.description}</p>
          {reviewDialog?.requiresNote && (
            <>
              <label htmlFor="review-dialog-note">Feedback note (at least 3 characters)</label>
              <textarea
                id="review-dialog-note"
                value={reviewNote}
                onChange={event => { setReviewNote(event.target.value); setReviewDialogError(""); }}
                minLength={3}
                maxLength={2000}
                placeholder="Describe what needs to be changed or why this is rejected"
                required
              />
            </>
          )}
          {reviewDialogError && <div className="dashboardAlert errorAlert" role="alert">{reviewDialogError}</div>}
          <div className="projectTools">
            <button type="submit" className="primary" disabled={busy}>{reviewDialog?.confirmLabel || "Confirm"}</button>
            <button type="button" className="secondaryAction" disabled={busy} onClick={() => setReviewDialog(null)}>Cancel</button>
          </div>
        </form>
      </Modal>
      <Modal open={adminCleanupOpen} onClose={closeAdminCleanupDialog} title="Confirm test data cleanup">
        <form className="dashboardForm adminCleanupConfirm" onSubmit={handleAdminCleanup}>
          <div className="adminCleanupWarning" role="alert">
            <strong>This action cannot be undone.</strong>
          <p>All non-admin accounts in this development database are treated as test accounts. Their eligible projects and related records will be permanently deleted. Financial records and any accounts or projects needed to preserve them will not be deleted.</p>
          </div>
          <label htmlFor="admin-cleanup-confirmation">Type DELETE ALL TEST DATA to confirm</label>
          <input
            id="admin-cleanup-confirmation"
            autoComplete="off"
            value={adminConfirmation}
            onChange={event => setAdminConfirmation(event.target.value)}
            required
          />
          {adminCleanupError && <div className="dashboardAlert errorAlert" role="alert">{adminCleanupError}</div>}
          <div className="adminCleanupActions">
            <button type="submit" className="adminCleanupButton" disabled={adminConfirmation !== "DELETE ALL TEST DATA" || adminCleanupBusy}>
              {adminCleanupBusy ? "Deleting…" : "Delete All Test Accounts & Projects"}
            </button>
            <button type="button" className="secondaryAction" disabled={adminCleanupBusy} onClick={closeAdminCleanupDialog}>Cancel</button>
          </div>
        </form>
      </Modal>
    </div>
  );

  function renderAvailable(project) {
    return (
      <ProjectCard key={project.id}>
        <span className="projectStatus statusOPEN">OPEN</span><h3>{project.title}</h3><p>{project.description}</p>
        <div className="projectCardMeta"><span><Wallet size={15} /> {money(project.budget)}</span><span><User size={15} /> {project.client?.name || "Client"}</span></div>
        <div className="projectCardMeta"><span><Clock3 size={15} /> Deadline: {dateLabel(project.deadline)}</span><span>{project.phases?.length || 0} phases</span></div>
        {project.phases?.length > 0 && <div className="availableMilestones">{project.phases.map(item => <span key={item.id}>Phase {item.phaseNumber}: {item.title} · {money(item.amount)}</span>)}</div>}
        <button className="primary" disabled={busy} onClick={() => handleAcceptProject(project.id)}>Accept project <CheckCircle2 size={16} /></button>
      </ProjectCard>
    );
  }

  function renderProject(project) {
    const milestones = project.milestones || [];
    const phases = project.phases || [];
    const completed = milestones.filter(item => item.status === "APPROVED").length;
    const completedPhases = phases.filter(item => item.status === "COMPLETED" || (item.status === "APPROVED" && item.payment?.status === "RELEASED")).length;
    const phaseReleased = phases.reduce((sum, item) => sum + (item.payment?.status === "RELEASED" ? item.amount : 0), 0);
    const progress = phases.length
      ? Math.round(completedPhases / phases.length * 100)
      : milestones.length ? Math.round(completed / milestones.length * 100) : 0;
    const transactions = project.transactions || [];
    const workspace = !isClient ? workspaces.find(item => item.project.id === project.id) : null;
    return (
      <ProjectCard className="workspaceProject" key={project.id}>
        <div className="projectCardTitle"><span className={`projectStatus status${project.status}`}>{statusLabel(project.status)}</span><span className={`fundingBadge funding${project.fundingStatus}`}>{statusLabel(project.fundingStatus)}</span></div>
        <h3>{project.title}</h3><p>{project.description}</p>
        <div className="projectCardMeta"><span><Wallet size={15} /> {money(project.budget)}</span><span><Clock3 size={15} /> {dateLabel(project.deadline)}</span></div>
        <div className="projectCardMeta"><span>{isClient ? "Freelancer" : "Client"}: {isClient ? project.freelancer?.name || "Not assigned" : project.client?.name || "Client"}</span><span>{phases.length ? `${phases.length} phases` : `${milestones.length} milestones`}</span></div>
        <div className="progressLabel"><span>{phases.length ? "Phase progress" : "Milestone progress"}</span><strong>{phases.length ? `${completedPhases}/${phases.length}` : `${completed}/${milestones.length}`} · {progress}%</strong></div><div className="progressTrack"><i style={{ width: `${progress}%` }} /></div>
        {phases.length > 0 && <div className="projectCardMeta"><span>Released: {money(phaseReleased)}</span><span>Remaining: {money(Math.max(0, project.budget - phaseReleased))}</span></div>}
        {isClient && ((project.status === "OPEN" && phases.every(phase => phase.status === "LOCKED")) ||
          (project.status === "IN_PROGRESS" && phases.length > 0 && phases.every(phase => phase.status === "COMPLETED" && phase.payment?.status === "RELEASED") && project.budget - phaseReleased > 0)) && (
          <div className="phaseConfiguration">
            {phaseConfigProject !== project.id ? <button className="secondaryAction" onClick={() => beginPhaseConfiguration(project)}><Plus size={14} /> Manage Project Phases</button> : <form className="dashboardForm" onSubmit={event => handlePhaseConfiguration(event, project)}>
              <h3>{phaseConfigMode === "append" ? "Configure remaining project phases" : "Revise project phases"}</h3>
              <p className="formHint">This updates the phase collection for this same project. Remaining allocation: {money(phaseConfigMode === "append" ? project.budget - phases.reduce((sum, phase) => sum + phase.amount, 0) : project.budget)}.</p>
              <div className="formSubhead"><strong>{phaseConfigMode === "append" ? "Additional phases" : "Complete phase plan"}</strong><button type="button" className="textButton" onClick={() => setPhaseConfigForm(current => [...current, phaseConfigMode === "append" ? phaseAfter(new Date(`${current.at(-1)?.deadline || phases.at(-1)?.deadline || new Date().toISOString().slice(0, 10)}T23:59:59.999Z`)) : emptyPhase(current.length)])}>+ Add phase</button></div>
              {phaseConfigForm.map((phase, index) => <div className="milestoneDraft phaseDraft" key={`managed-phase-${project.id}-${index}`}>
                <strong>Phase {phaseConfigMode === "append" ? phases.length + index + 1 : index + 1}</strong>
                <label>Title</label><input value={phase.title} onChange={event => updateConfiguredPhase(index, "title", event.target.value)} minLength={3} required />
                <label>Description</label><textarea value={phase.description} onChange={event => updateConfiguredPhase(index, "description", event.target.value)} minLength={10} required />
                <div className="formTwoCol"><div><label>Amount (₹)</label><input type="number" min="0.01" step="0.01" value={phase.amount} onChange={event => updateConfiguredPhase(index, "amount", event.target.value)} required /></div><div><label>Start / deadline</label><input type="date" value={phase.startDate} onChange={event => updateConfiguredPhase(index, "startDate", event.target.value)} required /><input type="date" value={phase.deadline} onChange={event => updateConfiguredPhase(index, "deadline", event.target.value)} required /></div></div>
                <div className="formTwoCol"><div><label>Expected deliverables</label><textarea value={phase.expectedDeliverables} onChange={event => updateConfiguredPhase(index, "expectedDeliverables", event.target.value)} minLength={3} required /></div><div><label>Acceptance criteria</label><textarea value={phase.acceptanceCriteria} onChange={event => updateConfiguredPhase(index, "acceptanceCriteria", event.target.value)} minLength={3} required /></div></div>
                <label>Reference links (one HTTPS URL per line)</label><textarea value={(phase.referenceFiles || []).join("\n")} onChange={event => updateConfiguredPhase(index, "referenceFiles", event.target.value.split("\n").map(value => value.trim()).filter(Boolean))} />
                {phaseConfigForm.length > (phaseConfigMode === "append" ? Math.max(2, 3 - phases.length) : 3) && <button type="button" className="textButton removeDraft" onClick={() => setPhaseConfigForm(current => current.filter((_, phaseIndex) => phaseIndex !== index))}>Remove phase</button>}
              </div>)}
              <p className="formHint">Current allocations: {money(phaseConfigForm.reduce((sum, phase) => sum + (Number(phase.amount) || 0), 0))}</p>
              <div className="projectTools"><button className="primary" disabled={busy}>{busy ? "Saving…" : "Save phase plan"}</button><button type="button" className="secondaryAction" onClick={() => setPhaseConfigProject("")}>Cancel</button></div>
            </form>}
          </div>
        )}
        {isClient && project.freelancer && <div className="assignedFreelancer"><User size={15} /><span><b>{project.freelancer.name}</b>{project.freelancer.email}</span></div>}
        {isClient && project.status === "OPEN" && !project.freelancerId && freelancers.length > 0 && (
          <div className="assignControls">
            <select
              aria-label={`Assign freelancer to ${project.title}`}
              value={assignFreelancerByProject[project.id] || ""}
              onChange={event => setAssignFreelancerByProject(current => ({ ...current, [project.id]: event.target.value }))}
            >
              <option value="">Select a registered freelancer…</option>
              {freelancers.map(person => (
                <option key={person.id} value={person.id}>
                  {person.name}{person.email ? ` (${person.email})` : ""}{person.professionalTitle ? ` · ${person.professionalTitle}` : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondaryAction"
              disabled={busy || !assignFreelancerByProject[project.id]}
              onClick={() => handleAssignFreelancer(project.id, assignFreelancerByProject[project.id])}
            >
              Assign freelancer
            </button>
          </div>
        )}
        {!isClient && workspaceCodes[project.id] && (
          <div className="pairingCode">
            <code>{workspaceCodes[project.id]}</code>
            <button type="button" className="secondaryAction" onClick={() => copyWorkspaceCode(workspaceCodes[project.id])}>
              <Copy size={14} /> Copy Workspace Code
            </button>
          </div>
        )}
        {!isClient && <div className="projectTools"><button className="secondaryAction" onClick={() => setActiveView("vscode")}><Code2 size={14} /> Universal Workspace Access</button><button className="secondaryAction" onClick={() => { setActiveView("deploy"); showDeploymentHistory(project.id); }}><CloudUpload size={14} /> Deploy setup</button></div>}

        {isClient && project.status === "IN_PROGRESS" && project.fundingStatus === "UNFUNDED" && (
          <div className="demoFunding">
            <p>Record a simulated funding event so approved milestones can be released in the demo ledger.</p>
            <button className="secondaryAction" disabled={busy || (!milestones.length && !phases.length)} onClick={() => runAction(() => recordDemoFunding(project.id), "Demo funding recorded. No payment was made.")}>Record demo funding · {money(project.budget)}</button>
          </div>
        )}
        {isClient && project.status === "OPEN" && phases.length === 0 && <button className="secondaryAction" onClick={() => setMilestoneProject(milestoneProject === project.id ? "" : project.id)}><Plus size={15} /> Add milestone</button>}
        {isClient && project.status === "IN_PROGRESS" && project.fundingStatus === "UNFUNDED" && milestones.every(item => item.status === "PENDING") && phases.every(item => ["LOCKED", "READY_TO_START"].includes(item.status) && !item.submissions?.length && !item.payment) && <button className="secondaryAction" disabled={busy} onClick={() => handleReassignProject(project.id)}>Reopen for freelancer reassignment</button>}
        {isClient && project.status === "IN_PROGRESS" && <button className="textButton" disabled={busy} onClick={() => handleCancelProject(project.id)}>Cancel project and revoke workspace access</button>}
        {milestoneProject === project.id && (
          <form className="dashboardForm milestoneForm" onSubmit={handleAddMilestone}>
            <h3>New milestone</h3><label>Title</label><input value={milestoneForm.title} onChange={event => setMilestoneForm({ ...milestoneForm, title: event.target.value })} minLength={2} required />
            <label>Description</label><textarea value={milestoneForm.description} onChange={event => setMilestoneForm({ ...milestoneForm, description: event.target.value })} />
            <div className="formTwoCol"><div><label>Amount (₹)</label><input type="number" min="0.01" step="0.01" value={milestoneForm.amount} onChange={event => setMilestoneForm({ ...milestoneForm, amount: event.target.value })} required /></div><div><label>Due date</label><input type="date" value={milestoneForm.dueDate} onChange={event => setMilestoneForm({ ...milestoneForm, dueDate: event.target.value })} /></div></div>
            <button className="primary" disabled={busy}>Save milestone</button>
          </form>
        )}

        {phases.length > 0 && <section className="phaseWorkspace">
          <div className="milestoneHeading">{isClient ? "Manage Project Phases" : "My Project Phases"}</div>
          <p className="formHint">One project, sequential payment phases. Each release below is a DEMO ledger entry; PayPact does not hold or transfer real funds.</p>
          <div className="phaseList">{phases.map(phase => {
            const latestSubmission = phase.submissions?.[0];
            const canSubmit = !isClient && project.freelancerId === user.id &&
              ["READY_TO_START", "IN_PROGRESS", "REVISION_REQUESTED"].includes(phase.status);
            return <PhaseCard key={phase.id}>
              <div className="phaseCardHead">
                <div><small>PHASE {phase.phaseNumber}</small><h3>{phase.title}</h3></div>
                <span className={`projectStatus status${phase.status}`}>{statusLabel(phase.status)}</span>
              </div>
              <p>{phase.description}</p>
              <div className="projectCardMeta"><span><Wallet size={15} /> {money(phase.amount)}</span><span><Clock3 size={15} /> {dateLabel(phase.deadline)}</span></div>
              <div className="phaseDetails"><div><strong>Expected deliverables</strong><p>{phase.expectedDeliverables}</p></div><div><strong>Acceptance criteria</strong><p>{phase.acceptanceCriteria}</p></div></div>
              {(Array.isArray(phase.referenceFiles) ? phase.referenceFiles : JSON.parse(phase.referenceFiles || "[]")).length > 0 && <div className="phaseReferenceLinks"><strong>References</strong>{(Array.isArray(phase.referenceFiles) ? phase.referenceFiles : JSON.parse(phase.referenceFiles || "[]")).map((url, index) => <a key={`${phase.id}-ref-${index}`} href={url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Reference {index + 1}</a>)}</div>}
              <div className="phasePaymentSummary"><span>Payment status</span><strong>{(phase.payment?.status || "NOT_RELEASED").replaceAll("_", " ")}</strong></div>
              {phase.payment?.failureMessage && <p className="milestoneNote revisionNote">{phase.payment.failureMessage}</p>}
              {phase.payment?.status === "FAILED" && isClient && <button className="secondaryAction" disabled={busy} onClick={() => runAction(async () => {
                const result = await retryPhasePayment(project.id, phase.id);
                if (result.status === "FAILED") throw new Error("Payment release was not confirmed. You can retry again; the next phase remains locked.");
              }, "Phase payment retry succeeded in demo mode; no real funds moved.")}>Retry demo release</button>}
              {phase.submissions?.length > 0 && <div className="phaseSubmissionHistory"><strong>Submission history</strong>{phase.submissions.map(submission => <div className="phaseSubmission" key={submission.id}>
                <div className="phaseSubmissionTitle"><b>{submission.title}</b><span className={`projectStatus status${submission.status}`}>{statusLabel(submission.status)}</span></div>
                <p>{submission.description}</p>
                <div className="submissionLinks">
                  {submission.githubUrl && <a href={submission.githubUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> GitHub repository</a>}
                  {submission.liveUrl && <a href={submission.liveUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Live project</a>}
                  {submission.demoUrl && <a href={submission.demoUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Demo</a>}
                </div>
                {submission.notes && <p className="formHint">Notes: {submission.notes}</p>}
                {submission.attachments?.length > 0 && <div className="submissionAttachments">{submission.attachments.map(attachment => <SecureAttachment key={attachment.id} attachment={attachment} image={attachment.mimeType.startsWith("image/")} endpoint="/api/phase-attachments" />)}</div>}
                {submission.revisions?.map(revision => <div className="milestoneNote" key={revision.id}><b>{revision.action.replaceAll("_", " ")}:</b> {revision.note} · {dateLabel(revision.createdAt)}</div>)}
                {isClient && submission.status === "SUBMITTED" && <div className="submissionReviewActions">
                  <button className="primary" disabled={busy || project.fundingStatus === "UNFUNDED"} onClick={() => handlePhaseReview(project.id, phase, submission, "APPROVE")}><CheckCircle2 size={15} /> Approve & release</button>
                  <button className="secondaryAction" disabled={busy} onClick={() => handlePhaseReview(project.id, phase, submission, "REVISION")}>Request revision</button>
                  <button className="textButton rejectAction" disabled={busy} onClick={() => handlePhaseReview(project.id, phase, submission, "REJECT")}>Reject submission</button>
                  {project.fundingStatus === "UNFUNDED" && <small>Record demo funding before approving. No payment is made.</small>}
                </div>}
              </div>)}</div>}
              {canSubmit && <div className="phaseSubmit">
                {phaseSubmissionId !== phase.id ? <button className="primary" disabled={busy} onClick={() => { setPhaseSubmissionId(phase.id); setPhaseSubmissionForm(emptyPhaseSubmission()); setPhaseSubmissionFiles([]); }}>Submit Phase Work</button> : <form className="dashboardForm" onSubmit={event => handlePhaseSubmission(event, project.id, phase.id)}>
                  <h4>Submit Phase {phase.phaseNumber} work</h4>
                  <label>Completion title</label><input value={phaseSubmissionForm.title} onChange={event => setPhaseSubmissionForm({ ...phaseSubmissionForm, title: event.target.value })} minLength={3} maxLength={160} required />
                  <label>Detailed work description</label><textarea value={phaseSubmissionForm.description} onChange={event => setPhaseSubmissionForm({ ...phaseSubmissionForm, description: event.target.value })} minLength={10} maxLength={5000} required />
                  <div className="formTwoCol"><div><label>GitHub repository URL</label><input type="url" value={phaseSubmissionForm.githubUrl} onChange={event => setPhaseSubmissionForm({ ...phaseSubmissionForm, githubUrl: event.target.value })} placeholder="https://github.com/account/repository" /></div><div><label>Live project URL</label><input type="url" value={phaseSubmissionForm.liveUrl} onChange={event => setPhaseSubmissionForm({ ...phaseSubmissionForm, liveUrl: event.target.value })} placeholder="https://your-site.example" /></div></div>
                  <label>Demo URL</label><input type="url" value={phaseSubmissionForm.demoUrl} onChange={event => setPhaseSubmissionForm({ ...phaseSubmissionForm, demoUrl: event.target.value })} placeholder="https://demo.example" />
                  <label>Screenshots, supporting documents or ZIP (max 5 files, 5 MB each)</label><input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.zip" multiple onChange={event => setPhaseSubmissionFiles([...event.target.files])} />
                  {phaseSubmissionFiles.length > 0 && <span className="formHint">Selected: {phaseSubmissionFiles.map(file => file.name).join(", ")}</span>}
                  <label>Additional notes</label><textarea value={phaseSubmissionForm.notes} onChange={event => setPhaseSubmissionForm({ ...phaseSubmissionForm, notes: event.target.value })} maxLength={5000} />
                  <div className="projectTools"><button className="primary" disabled={busy}>Submit Phase Work</button><button type="button" className="secondaryAction" onClick={() => { setPhaseSubmissionId(""); setPhaseSubmissionFiles([]); }}>Cancel</button></div>
                </form>}
              </div>}
            </PhaseCard>;
          })}</div>
        </section>}

        {(phases.length === 0 || milestones.length > 0) && <>
        <div className="milestoneHeading">Milestones and review</div>
        {milestones.length ? <div className="dashboardMilestones">{milestones.map(milestone => {
          const submissions = milestone.submissions || [];
          const latestSubmission = submissions[0];
          return <div className="dashboardMilestone enhancedMilestone" key={milestone.id}>
            <div className="milestoneInfo"><strong>{milestone.title}</strong><span>{milestone.description || "No description"}</span><small>{money(milestone.amount)} · Due {dateLabel(milestone.dueDate)}</small>
              {milestone.submissionNote && <span className="milestoneNote"><b>Submission:</b> {milestone.submissionNote}</span>}
              {milestone.revisionNote && <span className="milestoneNote revisionNote"><b>Revision requested:</b> {milestone.revisionNote}</span>}
            </div>
            <div className="milestoneActions"><span className={`projectStatus status${milestone.status}`}>{statusLabel(milestone.status)}</span><span className={`paymentStatus payment${milestone.paymentStatus}`}>{statusLabel(milestone.paymentStatus)}</span>
              {!isClient && ["PENDING", "REVISION_REQUESTED"].includes(milestone.status) && <button className="smallAction" disabled={busy} onClick={() => { setSubmissionMilestone(submissionMilestone === milestone.id ? "" : milestone.id); setSubmissionForm(emptySubmission()); setSubmissionFiles([]); }}><Upload size={14} /> Submit Completed Project</button>}
              {isClient && milestone.status === "SUBMITTED" && !latestSubmission && <div className="reviewActions"><button className="smallAction" disabled={busy || project.fundingStatus === "UNFUNDED"} onClick={() => runAction(() => approveMilestone(project.id, milestone.id), `Approved. Demo release recorded at a 2% platform fee (${money(milestone.amount * 0.02)}).`)}><CheckCircle2 size={14} /> Approve & release</button><button className="textButton" disabled={busy} onClick={() => openReviewDialog({ title: `Request revision for ${milestone.title}`, description: "Describe what needs to be revised.", requiresNote: true, confirmLabel: "Request revision", onConfirm: note => runAction(() => requestMilestoneRevision(project.id, milestone.id, note), "Revision requested and sent to the freelancer.") })}>Request revision</button></div>}
            </div>
            {submissionMilestone === milestone.id && !isClient && <form className="dashboardForm submissionForm" onSubmit={event => handleSubmission(event, project.id, milestone.id)}>
              <h3>Submit completed project</h3>
              <label>Completion title</label><input value={submissionForm.title} onChange={event => setSubmissionForm({ ...submissionForm, title: event.target.value })} minLength={3} maxLength={160} required />
              <label>Completion description</label><textarea value={submissionForm.description} onChange={event => setSubmissionForm({ ...submissionForm, description: event.target.value })} minLength={10} maxLength={5000} required placeholder="Describe the delivered work and how to review it" />
              <div className="formTwoCol"><div><label>Live website URL (HTTPS)</label><input type="url" pattern="https://.*" value={submissionForm.liveUrl} onChange={event => setSubmissionForm({ ...submissionForm, liveUrl: event.target.value })} placeholder="https://your-site.example" /></div><div><label>GitHub repository URL</label><input type="url" value={submissionForm.githubUrl} onChange={event => setSubmissionForm({ ...submissionForm, githubUrl: event.target.value })} placeholder="https://github.com/account/repo" /></div></div>
              <label>Demonstration URL (HTTPS)</label><input type="url" pattern="https://.*" value={submissionForm.demoUrl} onChange={event => setSubmissionForm({ ...submissionForm, demoUrl: event.target.value })} placeholder="https://demo.example" />
              <label>Submission notes</label><textarea value={submissionForm.notes} onChange={event => setSubmissionForm({ ...submissionForm, notes: event.target.value })} maxLength={5000} placeholder="Testing instructions, login-free preview notes, or handover details" />
              <label>Screenshots and optional ZIP source (5 files, up to 5 MB each)</label><input type="file" accept=".png,.jpg,.jpeg,.webp,.zip" multiple onChange={event => setSubmissionFiles(Array.from(event.target.files || []))} />
              {submissionFiles.length > 0 && <span className="formHint">Selected: {submissionFiles.map(file => file.name).join(", ")}</span>}
              <p className="formHint">Files are stored privately and accessible only to the client and assigned freelancer. Never attach credentials, .env files, private keys, or third-party data without permission.</p>
              <button className="primary" disabled={busy}>{busy ? "Submitting…" : "Submit Completed Project"}</button>
            </form>}
            {submissions.map(submission => <section className="submissionCard" key={submission.id}>
              <div className="submissionCardHead"><div><small>SUBMITTED {new Date(submission.submittedAt).toLocaleString()}</small><h4>{submission.title}</h4></div><span className={`projectStatus status${submission.status}`}>{statusLabel(submission.status)}</span></div>
              <p>{submission.description}</p>
              {submission.notes && <div className="submissionNotes"><b>Completion notes</b><p>{submission.notes}</p></div>}
              <div className="submissionLinks">
                {submission.liveUrl && <a className="secondaryAction" href={submission.liveUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> {isClient && submission.status === "APPROVED" ? "View approved website" : "Open live website"}</a>}
                {submission.githubUrl && <a className="secondaryAction" href={submission.githubUrl} target="_blank" rel="noreferrer"><Link2 size={14} /> Open GitHub repository</a>}
                {submission.demoUrl && <a className="secondaryAction" href={submission.demoUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open demonstration</a>}
                {!isClient && workspace?.connections?.some(connection => connection.status === "CONNECTED") && <button className="secondaryAction" onClick={() => { window.location.href = `vscode://paypact.paypact-vscode/open?projectId=${encodeURIComponent(project.id)}`; }}><Code2 size={14} /> Open Project in VS Code</button>}
                {!isClient && !workspace?.connections?.some(connection => connection.status === "CONNECTED") && <button className="secondaryAction" onClick={() => setActiveView("vscode")}><Code2 size={14} /> Workspace Access</button>}
                {submission.attachments?.filter(file => !file.mimeType.startsWith("image/")).map(file => <SecureAttachment key={file.id} attachment={file} />)}
              </div>
              {submission.liveUrl && <div className="previewFrameWrap"><div className="previewFrameLabel"><span>Live website preview · embedding depends on the website's security policy</span><a href={submission.liveUrl} target="_blank" rel="noreferrer">Open in new tab ↗</a></div><iframe title={`${submission.title} live preview`} src={submission.liveUrl} sandbox="allow-scripts allow-forms allow-popups" referrerPolicy="no-referrer" loading="lazy" /></div>}
              {submission.attachments?.some(file => file.mimeType.startsWith("image/")) && <div className="screenshotGallery">{submission.attachments.filter(file => file.mimeType.startsWith("image/")).map(file => <SecureAttachment key={file.id} attachment={file} image />)}</div>}
              {isClient && submission.status === "SUBMITTED" && <div className="submissionReviewActions"><button className="primary" disabled={busy || project.fundingStatus === "UNFUNDED"} onClick={() => handleReviewSubmission(submission, "APPROVE")}><CheckCircle2 size={15} /> Approve Project</button><button className="secondaryAction" disabled={busy} onClick={() => handleReviewSubmission(submission, "REVISION")}>Request Revision</button><button className="textButton rejectAction" disabled={busy} onClick={() => handleReviewSubmission(submission, "REJECT")}>Reject Submission</button>{project.fundingStatus === "UNFUNDED" && <small>Record demo funding before approving. No payment is made.</small>}</div>}
              {!isClient && submission.status === "APPROVED" && submission.liveUrl && <a className="secondaryAction" href={submission.liveUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> View Live Website</a>}
            </section>)}
          </div>;
        })}</div> : <p className="emptyMilestones">No milestones yet. Add deliverables with clear amounts and due dates.</p>}
        </>}

        {(transactions.length > 0 || project.events?.length > 0 || project.paymentLedger?.length > 0) && <details className="projectHistory"><summary>Payment ledger & project history</summary>
          {transactions.length > 0 && <div className="historyGroup"><strong>Demo payment transactions</strong>{transactions.map(transaction => <div className="historyRow" key={transaction.id}><span>{transaction.type === "FUNDING" ? "Demo funding" : `Release · ${transaction.milestoneId ? milestones.find(item => item.id === transaction.milestoneId)?.title || "Milestone" : "Milestone"}`}</span><span>{money(transaction.amount)}{transaction.fee ? ` · 2% fee ${money(transaction.fee)}` : ""}</span><small>{transaction.status.replaceAll("_", " ")} · {dateLabel(transaction.createdAt)}</small></div>)}</div>}
          {project.paymentLedger?.length > 0 && <div className="historyGroup"><strong>Phase payment ledger (demo)</strong>{project.paymentLedger.map(entry => <div className="historyRow" key={entry.id}><span>{entry.type} · Phase {entry.phase?.phaseNumber || "—"} {entry.phase?.title || ""}</span><span>{money(entry.amount)}{entry.fee ? ` · 2% fee ${money(entry.fee)}` : ""}</span><small>{entry.mode} · {entry.status.replaceAll("_", " ")} · {dateLabel(entry.createdAt)}</small></div>)}</div>}
          {project.events?.length > 0 && <div className="historyGroup"><strong>Activity</strong>{project.events.map(event => <div className="historyRow" key={event.id}><span>{event.message}</span><small>{event.actor?.name} · {dateLabel(event.createdAt)}</small></div>)}</div>}
        </details>}
      </ProjectCard>
    );
  }
}
