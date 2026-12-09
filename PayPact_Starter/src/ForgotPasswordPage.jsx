import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, LoaderCircle, ShieldCheck } from "lucide-react";
import { resetPassword, requestPasswordReset, verifyPasswordReset } from "./api";
import { Badge, Button, FormField, PasswordInput, useToast } from "./components/ui";

function maskContact(identifier) {
  const [name = "", domain = ""] = identifier.split("@");
  return `${name.slice(0, 1)}••••@${domain}`;
}

export default function ForgotPasswordPage({ onBack }) {
  const notify = useToast();
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState(0);
  const [identifier, setIdentifier] = useState("");
  const [otp, setOtp] = useState(() => Array(6).fill(""));
  const [resetToken, setResetToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(600);
  const [resendLeft, setResendLeft] = useState(30);
  const otpRefs = useRef([]);

  useEffect(() => {
    if (step !== 1 || (secondsLeft <= 0 && resendLeft <= 0)) return undefined;
    const timer = window.setInterval(() => {
      setSecondsLeft(value => Math.max(0, value - 1));
      setResendLeft(value => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step, secondsLeft > 0 || resendLeft > 0]);

  useEffect(() => {
    if (step === 1) otpRefs.current[0]?.focus();
  }, [step]);

  async function sendCode(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await requestPasswordReset(identifier.trim());
      setSecondsLeft(result.expiresInSeconds || 600);
      setResendLeft(result.resendAfterSeconds || 30);
      setStep(1);
      notify(`If an account exists, an OTP has been sent to ${maskContact(identifier)}.`);
    } catch (requestError) {
      setError(requestError.message || "Unable to request a reset code.");
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (resendLeft > 0 || busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await requestPasswordReset(identifier.trim());
      setSecondsLeft(result.expiresInSeconds || 600);
      setResendLeft(result.resendAfterSeconds || 30);
      setOtp(Array(6).fill(""));
      notify("If an account exists, a new OTP has been sent.");
    } catch (requestError) {
      setError(requestError.message || "Unable to resend the code.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event) {
    event.preventDefault();
    setError("");
    if (otp.some(digit => !digit)) {
      setError("Enter the 6-digit code.");
      return;
    }
    setBusy(true);
    try {
      const result = await verifyPasswordReset(identifier.trim(), otp.join(""));
      setResetToken(result.resetToken);
      setStep(2);
    } catch (verifyError) {
      setError(verifyError.message || "The code is invalid or expired.");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError("Use at least 8 characters, including one letter and one number.");
      return;
    }
    setBusy(true);
    try {
      await resetPassword(resetToken, password);
      setPassword("");
      setConfirmPassword("");
      setStep(3);
    } catch (resetError) {
      setError(resetError.message || "Unable to reset the password.");
    } finally {
      setBusy(false);
    }
  }

  function goBack() {
    setError("");
    if (step > 0 && step < 3) setStep(current => current - 1);
    else onBack();
  }

  function updateOtp(index, value) {
    const digit = value.replace(/\D/g, "").slice(-1);
    const next = [...otp];
    next[index] = digit;
    setOtp(next);
    if (digit && index < 5) otpRefs.current[index + 1]?.focus();
  }

  function handleOtpPaste(event) {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    event.preventDefault();
    setOtp([...pasted.padEnd(6, " ").slice(0, 6)].map(value => value.trim()));
    otpRefs.current[Math.min(pasted.length, 5)]?.focus();
  }

  return (
    <main className="pp-auth-shell">
      <aside className="pp-auth-aside">
        <button className="pp-auth-back" type="button" onClick={goBack}><ArrowLeft size={16} /> Back</button>
        <div className="pp-auth-brand"><span className="pp-brand-mark"><ShieldCheck size={19} /></span><span>paypact<span className="pp-brand-period">.</span></span></div>
        <div className="pp-auth-pitch">
          <Badge><ShieldCheck size={13} /> ACCOUNT SECURITY</Badge>
          <h1>Back to your<br /><span>workspace.</span></h1>
          <p>Verify your account with a short-lived code, then choose a new password.</p>
          <ul>
            <li><Check size={15} /> Codes expire after 10 minutes</li>
            <li><Check size={15} /> Reset sessions can only be used once</li>
            <li><Check size={15} /> Your project data stays protected</li>
          </ul>
        </div>
        <div className="pp-auth-aside-note"><ShieldCheck size={14} /> PayPact will never ask you to share your password.</div>
      </aside>
      <section className="pp-auth-content">
        <div className="pp-auth-mobile-brand"><span className="pp-brand-mark"><ShieldCheck size={19} /></span><span>paypact<span className="pp-brand-period">.</span></span></div>
        <div className="pp-auth-card pp-recovery-card">
          <Badge tone="neutral">PASSWORD RECOVERY · {step + 1}/4</Badge>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: reduceMotion ? 0 : .16 }}
            >
              {step === 0 && (
                <form onSubmit={sendCode}>
                  <h2>Reset your password</h2>
                  <p className="pp-auth-subtitle">We will send a one-time verification code to your registered email address.</p>
                  <FormField
                    id="recovery-identifier"
                    label="Registered email address"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={identifier}
                    onChange={event => setIdentifier(event.target.value)}
                    placeholder="you@example.com"
                    maxLength={254}
                    required
                  />
                  {error && <div className="pp-auth-error" role="alert">{error}</div>}
                  <Button className="pp-auth-submit" type="submit" disabled={busy || !identifier.trim()}>
                    {busy ? <><LoaderCircle size={17} className="pp-spinner" /> Sending code…</> : <>Send verification code <ArrowRight size={17} /></>}
                  </Button>
                </form>
              )}
              {step === 1 && (
                <form onSubmit={verifyCode}>
                  <h2>Enter your code</h2>
                  <p className="pp-auth-subtitle">If an account exists, a code was sent to {maskContact(identifier)}.</p>
                  <div className="pp-otp-inputs" onPaste={handleOtpPaste}>
                    {Array.from({ length: 6 }, (_, index) => (
                      <input
                        key={index}
                        ref={element => { otpRefs.current[index] = element; }}
                        type="text"
                        inputMode="numeric"
                        autoComplete={index === 0 ? "one-time-code" : "off"}
                        aria-label={`Verification code digit ${index + 1}`}
                        maxLength={1}
                        value={otp[index] || ""}
                        onChange={event => updateOtp(index, event.target.value)}
                        onKeyDown={event => {
                          if (event.key === "Backspace" && !otp[index] && index > 0) otpRefs.current[index - 1]?.focus();
                          if (event.key === "ArrowLeft" && index > 0) otpRefs.current[index - 1]?.focus();
                          if (event.key === "ArrowRight" && index < 5) otpRefs.current[index + 1]?.focus();
                        }}
                      />
                    ))}
                  </div>
                  <p className="pp-otp-countdown">{secondsLeft > 0 ? `Code expires in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}` : "This code has expired."}</p>
                  {error && <div className="pp-auth-error" role="alert">{error}</div>}
                  <Button className="pp-auth-submit" type="submit" disabled={busy || otp.some(digit => !digit) || secondsLeft === 0}>
                    {busy ? <><LoaderCircle size={17} className="pp-spinner" /> Verifying…</> : <>Verify code <ArrowRight size={17} /></>}
                  </Button>
                  <button className="pp-auth-resend" type="button" onClick={resendCode} disabled={busy || resendLeft > 0}>
                    {resendLeft > 0 ? `Resend code in ${resendLeft}s` : "Resend code"}
                  </button>
                </form>
              )}
              {step === 2 && (
                <form onSubmit={savePassword}>
                  <h2>Create a new password</h2>
                  <p className="pp-auth-subtitle">Use at least 8 characters, with one letter and one number.</p>
                  <PasswordInput id="new-password" label="New password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} required />
                  <PasswordInput id="confirm-password" label="Confirm new password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required />
                  <div className="pp-password-strength" aria-live="polite">
                    {password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password) ? "Password strength: meets requirements" : "Password strength: add 8 characters, a letter and a number"}
                  </div>
                  {error && <div className="pp-auth-error" role="alert">{error}</div>}
                  <Button className="pp-auth-submit" type="submit" disabled={busy}>
                    {busy ? <><LoaderCircle size={17} className="pp-spinner" /> Updating…</> : <>Update password <ArrowRight size={17} /></>}
                  </Button>
                </form>
              )}
              {step === 3 && (
                <div className="pp-recovery-success">
                  <span><Check size={24} /></span>
                  <h2>Password updated</h2>
                  <p className="pp-auth-subtitle">Your password has been reset. Sign in with your new password.</p>
                  <Button className="pp-auth-submit" type="button" onClick={onBack}>Back to Login <ArrowRight size={17} /></Button>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
          {step > 0 && step < 3 && <button className="pp-auth-step-back" type="button" onClick={goBack}><ArrowLeft size={14} /> Back</button>}
        </div>
        <p className="pp-auth-content-foot">A clearer workspace for freelance collaboration.</p>
      </section>
    </main>
  );
}
