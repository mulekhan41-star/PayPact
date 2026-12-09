import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
import { resendRegistrationEmailOtp, verifyRegistrationEmailOtp } from "./api";
import { Badge, Button, FormField, Modal, PasswordInput, Skeleton } from "./components/ui";
import GoogleSignInButton from "./components/GoogleSignInButton";
import RegistrationWizard from "./RegistrationWizard";

const HeroScene = lazy(() => import("./components/illustrations/HeroScene"));

export default function AuthPage({
  screen,
  email,
  setEmail,
  password,
  setPassword,
  error,
  loading,
  onSubmit,
  onSessionVerified,
  needsVerificationEmail,
  onGoogleAuth,
  onGoogleRegister,
  onForgotPassword,
  onBack,
  onSwitch,
  initialRegistration
}) {
  const isRegister = screen === "register";
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [googleAccount, setGoogleAccount] = useState(null);
  const [googleCredential, setGoogleCredential] = useState("");
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyOtp, setVerifyOtp] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState("");
  const [verifyStatus, setVerifyStatus] = useState("");
  const [resendWait, setResendWait] = useState(0);

  useEffect(() => {
    if (resendWait <= 0) return undefined;
    const timer = window.setInterval(() => setResendWait(s => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resendWait > 0]);

  async function openPendingVerification() {
    setVerifyModalOpen(true);
    setVerifyError("");
    setVerifyStatus("");
    setVerifyOtp("");
    if (resendWait > 0 || !needsVerificationEmail) return;
    setVerifyBusy(true);
    try {
      const res = await resendRegistrationEmailOtp(needsVerificationEmail);
      setResendWait(res.resendAfterSeconds || 60);
      setVerifyStatus(res.message || "A verification code has been sent to your email address.");
    } catch (err) {
      setVerifyError(err.message || "Unable to send verification code.");
    } finally {
      setVerifyBusy(false);
    }
  }

  async function submitPendingVerification(event) {
    event.preventDefault();
    if (!/^\d{6}$/.test(verifyOtp.trim())) {
      setVerifyError("Enter the 6-digit verification code from your email.");
      return;
    }
    setVerifyBusy(true);
    setVerifyError("");
    try {
      const session = await verifyRegistrationEmailOtp(needsVerificationEmail, verifyOtp.trim());
      setVerifyModalOpen(false);
      onSessionVerified?.(session);
    } catch (err) {
      setVerifyError(err.message || "The code is invalid or expired.");
    } finally {
      setVerifyBusy(false);
    }
  }

  if (isRegister) {
    return (
      <RegistrationWizard
        error={error}
        loading={loading}
        onSubmit={onSubmit}
        onGoogleAuth={onGoogleAuth}
        onBack={onBack}
        onSwitch={onSwitch}
        initialRegistration={initialRegistration}
      />
    );
  }

  return (
    <main className="pp-auth-shell">
      <aside className="pp-auth-aside">
        <button className="pp-auth-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to PayPact</button>
        <div className="pp-auth-brand">
          <span className="pp-brand-mark"><ShieldCheck size={19} /></span>
          <span>paypact<span className="pp-brand-period">.</span></span>
        </div>
        <div className="pp-auth-pitch">
          <Badge><Sparkles size={13} /> YOUR PROJECT WORKSPACE</Badge>
          <h1>Make good work<br />feel <span>clearer.</span></h1>
          <p>Keep phases, submissions and feedback connected in one shared project space.</p>
          <ul>
            <li><Check size={15} /> One project, every phase</li>
            <li><Check size={15} /> Decisions with context</li>
            <li><Check size={15} /> Demo payments, clearly labelled</li>
          </ul>
        </div>
        <div className="pp-auth-illustration">
          <Suspense fallback={<Skeleton height={260} />}>
            <HeroScene />
          </Suspense>
        </div>
        <div className="pp-auth-aside-note"><ShieldCheck size={14} /> No real funds are held or transferred in demo mode.</div>
      </aside>

      <section className="pp-auth-content">
        <div className="pp-auth-mobile-brand">
          <span className="pp-brand-mark"><ShieldCheck size={19} /></span>
          <span>paypact<span className="pp-brand-period">.</span></span>
        </div>
        <form className="pp-auth-card" onSubmit={onSubmit} noValidate={false}>
          <Badge tone="neutral">WELCOME BACK</Badge>
          <h2>Sign in to PayPact</h2>
          <p className="pp-auth-subtitle">Your projects and phase updates are waiting.</p>

          <FormField
            id="auth-email"
            label="Email address"
            type="email"
            value={email}
            onChange={event => setEmail(event.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            maxLength={254}
            required
          />
          <PasswordInput
            id="auth-password"
            label="Password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            minLength={1}
            required
            autoComplete="current-password"
          />

          {!isRegister && (
            <div className="pp-auth-forgot-wrap">
              <button type="button" className="pp-auth-forgot" onClick={onForgotPassword}>Forgot password?</button>
            </div>
          )}

          {error && <div className="pp-auth-error" role="alert">{error}</div>}
          {needsVerificationEmail && (
            <button type="button" className="pp-auth-forgot" onClick={openPendingVerification}>
              Verify {needsVerificationEmail} now
            </button>
          )}

          <Button className="pp-auth-submit" type="submit" disabled={loading}>
            {loading ? <><LoaderCircle size={17} className="pp-spinner" /> Please wait…</> : <>Sign in <ArrowRight size={17} /></>}
          </Button>

          <GoogleSignInButton
            dividerText="or continue with email"
            onCredential={async credential => {
              const result = await onGoogleAuth(credential);
              if (result.needsRole) {
                setGoogleAccount(result.googleProfile);
                setGoogleCredential(credential);
                setRoleModalOpen(true);
              }
            }}
          />

          <div className="pp-auth-switch">
            <span>New to PayPact?</span>
            <button type="button" onClick={onSwitch}>Create account</button>
          </div>
          <p className="pp-auth-legal">By continuing, you agree to use PayPact as a project collaboration prototype. Payment records are demo-only.</p>
        </form>
        <p className="pp-auth-content-foot">A clearer workspace for freelance collaboration.</p>
      </section>
      <Modal open={roleModalOpen} onClose={() => setRoleModalOpen(false)} title="How will you use PayPact?">
        <div className="pp-google-role-modal">
          <p>
            {googleAccount
              ? `Continue as ${googleAccount.name} (${googleAccount.email}). Choose a role, complete your profile, and set a password. Google has already verified your email.`
              : "Choose a role, complete your profile, and set a password to create your account."}
          </p>
          <button
            type="button"
            className="pp-registration-role"
            disabled={!googleAccount}
            onClick={() => {
              setRoleModalOpen(false);
              onGoogleRegister("CLIENT", googleAccount, googleCredential);
            }}
          >
            <span className="pp-registration-role-icon"><ShieldCheck size={21} /></span>
            <span><strong>Register as Client</strong><small>Plan projects, find freelancers and review work.</small></span>
            <ArrowRight size={17} />
          </button>
          <button
            type="button"
            className="pp-registration-role"
            disabled={!googleAccount}
            onClick={() => {
              setRoleModalOpen(false);
              onGoogleRegister("FREELANCER", googleAccount, googleCredential);
            }}
          >
            <span className="pp-registration-role-icon"><Sparkles size={21} /></span>
            <span><strong>Register as Freelancer</strong><small>Showcase your skills and find project work.</small></span>
            <ArrowRight size={17} />
          </button>
        </div>
      </Modal>
      <Modal open={verifyModalOpen} onClose={() => !verifyBusy && setVerifyModalOpen(false)} title="Verify your email address">
        <form className="pp-google-role-modal" onSubmit={submitPendingVerification}>
          <p>Enter the six-digit verification code sent to <strong>{needsVerificationEmail}</strong>.</p>
          <FormField
            id="pending-verify-otp"
            label="Six-digit verification code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            value={verifyOtp}
            onChange={event => setVerifyOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="000000"
            required
          />
          {verifyStatus && <p>{verifyStatus}</p>}
          {verifyError && <div className="pp-auth-error" role="alert">{verifyError}</div>}
          <Button type="submit" disabled={verifyBusy || verifyOtp.length !== 6}>
            {verifyBusy ? <><LoaderCircle size={16} className="pp-spinner" /> Verifying…</> : <>Verify &amp; Sign in <ArrowRight size={16} /></>}
          </Button>
          <button
            type="button"
            className="pp-auth-resend"
            disabled={verifyBusy || resendWait > 0}
            onClick={async () => {
              setVerifyBusy(true);
              setVerifyError("");
              try {
                const res = await resendRegistrationEmailOtp(needsVerificationEmail);
                setResendWait(res.resendAfterSeconds || 60);
                setVerifyStatus(res.message || "Verification code sent.");
              } catch (err) {
                setVerifyError(err.message || "Unable to resend verification code.");
              } finally {
                setVerifyBusy(false);
              }
            }}
          >
            {resendWait > 0 ? `Resend code in ${resendWait}s` : "Resend verification code"}
          </button>
        </form>
      </Modal>
    </main>
  );
}
