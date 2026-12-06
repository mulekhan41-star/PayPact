import { lazy, Suspense, useState } from "react";
import { ArrowLeft, ArrowRight, Check, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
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
    </main>
  );
}
