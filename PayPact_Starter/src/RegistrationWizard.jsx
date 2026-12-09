import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft, ArrowRight, Check, ChevronLeft, LoaderCircle, LockKeyhole,
  ShieldCheck, Sparkles
} from "lucide-react";
import {
  registerWithGoogle,
  requestRegistrationEmailOtp,
  resendRegistrationEmailOtp,
  verifyRegistrationEmailOtp
} from "./api";
import { Badge, Button, FormField, PasswordInput, Skeleton } from "./components/ui";
import GoogleSignInButton from "./components/GoogleSignInButton";

const HeroScene = lazy(() => import("./components/illustrations/HeroScene"));

const callingCodes = [
  ["AR", "Argentina", "+54"],
  ["BR", "Brazil", "+55"],
  ["CN", "China", "+86"],
  ["IN", "India", "+91"],
  ["US", "United States", "+1"],
  ["GB", "United Kingdom", "+44"],
  ["CA", "Canada", "+1"],
  ["AU", "Australia", "+61"],
  ["NZ", "New Zealand", "+64"],
  ["AE", "United Arab Emirates", "+971"],
  ["DE", "Germany", "+49"],
  ["FR", "France", "+33"],
  ["ID", "Indonesia", "+62"],
  ["IE", "Ireland", "+353"],
  ["IL", "Israel", "+972"],
  ["IT", "Italy", "+39"],
  ["JP", "Japan", "+81"],
  ["MX", "Mexico", "+52"],
  ["NL", "Netherlands", "+31"],
  ["NO", "Norway", "+47"],
  ["PH", "Philippines", "+63"],
  ["PL", "Poland", "+48"],
  ["PT", "Portugal", "+351"],
  ["SA", "Saudi Arabia", "+966"],
  ["SG", "Singapore", "+65"],
  ["ZA", "South Africa", "+27"],
  ["KR", "South Korea", "+82"],
  ["ES", "Spain", "+34"],
  ["SE", "Sweden", "+46"],
  ["CH", "Switzerland", "+41"],
  ["TH", "Thailand", "+66"],
  ["TR", "Türkiye", "+90"]
];

const skillOptions = [
  "Product design", "UI/UX", "Brand identity", "Frontend development",
  "Backend development", "Full-stack development", "Mobile development",
  "React", "Node.js", "Python", "Data analysis", "Content writing",
  "Digital marketing", "SEO", "Video editing", "Illustration"
];

const initialForm = {
  role: "",
  name: "",
  email: "",
  phone: "",
  callingCode: "+91",
  whatsappNumber: "",
  city: "",
  state: "",
  country: "India",
  companyName: "",
  businessType: "",
  businessAddress: "",
  website: "",
  companyDescription: "",
  professionalTitle: "",
  skills: [],
  experienceLevel: "Beginner",
  address: "",
  portfolioUrl: "",
  githubUrl: "",
  linkedinUrl: "",
  biography: "",
  password: "",
  confirmPassword: "",
  consent: false
};

function toE164(countryCode, input) {
  let national = input.replace(/\D/g, "");
  const callingCodeDigits = countryCode.replace(/\D/g, "");
  if (input.trim().startsWith("+") && national.startsWith(callingCodeDigits)) {
    national = national.slice(callingCodeDigits.length);
  } else {
    national = national.replace(/^0+/, "");
  }
  const number = `+${callingCodeDigits}${national}`;
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}

function OtpInputs({ value, onChange, inputRefs }) {
  function updateDigit(index, digit) {
    const next = [...value];
    next[index] = digit.replace(/\D/g, "").slice(-1);
    onChange(next);
    if (next[index] && index < inputRefs.length - 1) inputRefs[index + 1].current?.focus();
  }

  return (
    <div className="pp-otp-inputs" role="group" aria-label="Six-digit email verification code">
      {value.map((digit, index) => (
        <input
          key={index}
          ref={inputRefs[index]}
          aria-label={`Verification digit ${index + 1}`}
          autoComplete={index === 0 ? "one-time-code" : "off"}
          inputMode="numeric"
          pattern="[0-9]"
          maxLength={1}
          value={digit}
          onChange={event => updateDigit(index, event.target.value)}
          onKeyDown={event => {
            if (event.key === "Backspace" && !value[index] && index > 0) inputRefs[index - 1].current?.focus();
            if (event.key === "ArrowLeft" && index > 0) inputRefs[index - 1].current?.focus();
            if (event.key === "ArrowRight" && index < inputRefs.length - 1) inputRefs[index + 1].current?.focus();
          }}
          onPaste={event => {
            const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
            if (!pasted) return;
            event.preventDefault();
            const next = [...value];
            [...pasted].forEach((character, characterIndex) => { next[characterIndex] = character; });
            onChange(next);
            inputRefs[Math.min(pasted.length, 5)].current?.focus();
          }}
          required
        />
      ))}
    </div>
  );
}

export default function RegistrationWizard({ error, loading, onSubmit, onGoogleAuth, onBack, onSwitch, initialRegistration }) {
  const reduceMotion = useReducedMotion();
  const [form, setForm] = useState(() => {
    if (!initialRegistration) return initialForm;
    const formData = { ...initialRegistration };
    delete formData.googleCredential;
    return { ...initialForm, ...formData };
  });
  const [step, setStep] = useState(initialRegistration?.role ? 2 : 1);
  const [flowError, setFlowError] = useState("");
  const [otpDigits, setOtpDigits] = useState(["", "", "", "", "", ""]);
  const [googleProfile, setGoogleProfile] = useState(() => (
    initialRegistration?.name && initialRegistration?.email
      ? { name: initialRegistration.name, email: initialRegistration.email }
      : null
  ));
  const [googleCredential, setGoogleCredential] = useState(initialRegistration?.googleCredential || "");
  const [requestedEmail, setRequestedEmail] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const [otpBusy, setOtpBusy] = useState(false);
  const formRef = useRef(null);
  const otpRequestInFlight = useRef(false);
  const otpRefs = useMemo(() => Array.from({ length: 6 }, () => ({ current: null })), []);
  const isClient = form.role === "CLIENT";
  const registrationStepCount = googleCredential ? 3 : 4;

  useEffect(() => {
    if (resendSeconds <= 0) return undefined;
    const timer = window.setInterval(() => {
      setResendSeconds(seconds => Math.max(0, seconds - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendSeconds > 0]);

  function updateField(field, value) {
    setForm(current => ({ ...current, [field]: value }));
    if (field === "email") {
      setRequestedEmail("");
      setResendSeconds(0);
      setOtpDigits(["", "", "", "", "", ""]);
    }
    setFlowError("");
  }

  function isHttpsOrBlank(value) {
    const trimmed = String(value || "").trim();
    if (!trimmed) return true;
    try {
      return new URL(trimmed).protocol === "https:";
    } catch {
      return false;
    }
  }

  function moveForward() {
    if (!formRef.current?.reportValidity()) return;
    if (isClient) {
      if (!isHttpsOrBlank(form.website)) {
        setFlowError("Company website must start with https:// or be left blank.");
        return;
      }
    } else {
      if (!form.skills.length) {
        setFlowError("Select at least one skill to continue.");
        return;
      }
      if (!isHttpsOrBlank(form.portfolioUrl) || !isHttpsOrBlank(form.githubUrl) || !isHttpsOrBlank(form.linkedinUrl)) {
        setFlowError("Portfolio, GitHub, and LinkedIn URLs must start with https:// or be left blank.");
        return;
      }
    }
    setFlowError("");
    setStep(current => current + 1);
  }

  function toggleSkill(skill) {
    const exists = form.skills.includes(skill);
    const next = exists ? form.skills.filter(item => item !== skill) : [...form.skills, skill];
    updateField("skills", next);
  }

  function getRegistrationPayload() {
    const payload = {
      ...form,
      phoneNumber: form.phone ? toE164(form.callingCode, form.phone) || "" : "",
      whatsappNumber: form.whatsappNumber
        ? toE164(form.callingCode, form.whatsappNumber) || ""
        : ""
    };
    delete payload.phone;
    delete payload.callingCode;
    delete payload.confirmPassword;
    return payload;
  }

  async function sendOtp(event) {
    if (otpRequestInFlight.current) return;
    if (!formRef.current?.reportValidity()) return;
    if (!googleCredential && requestedEmail === form.email.trim().toLowerCase() && resendSeconds > 0) {
      setFlowError("");
      setStep(4);
      return;
    }
    if (form.phone && !toE164(form.callingCode, form.phone)) {
      setFlowError("Enter a valid mobile number or leave it blank.");
      return;
    }
    if (form.whatsappNumber && !toE164(form.callingCode, form.whatsappNumber)) {
      setFlowError("Enter a valid WhatsApp number or leave it blank.");
      return;
    }
    if (form.password !== form.confirmPassword) {
      setFlowError("The passwords do not match.");
      return;
    }
    if (!/[A-Za-z]/.test(form.password) || !/\d/.test(form.password) || form.password.length < 8) {
      setFlowError("Use at least eight characters with one letter and one number.");
      return;
    }
    otpRequestInFlight.current = true;
    setOtpBusy(true);
    setFlowError("");
    try {
      if (googleCredential) {
        const session = await registerWithGoogle(googleCredential, getRegistrationPayload());
        await onSubmit(event, session);
        return;
      }

      const result = await requestRegistrationEmailOtp(getRegistrationPayload());
      setRequestedEmail(form.email.trim().toLowerCase());
      setOtpDigits(["", "", "", "", "", ""]);
      setResendSeconds(result.resendAfterSeconds || 60);
      setStep(4);
    } catch (requestError) {
      setFlowError(requestError.message || "Unable to request a verification code.");
    } finally {
      otpRequestInFlight.current = false;
      setOtpBusy(false);
    }
  }

  async function resendOtp() {
    if (otpRequestInFlight.current) return;
    otpRequestInFlight.current = true;
    setOtpBusy(true);
    setFlowError("");
    try {
      const result = await resendRegistrationEmailOtp(requestedEmail);
      setResendSeconds(result.resendAfterSeconds || 60);
      setOtpDigits(["", "", "", "", "", ""]);
    } catch (requestError) {
      setFlowError(requestError.message || "Unable to resend the verification code.");
    } finally {
      otpRequestInFlight.current = false;
      setOtpBusy(false);
    }
  }

  async function verifyOtp(event) {
    event.preventDefault();
    const otp = otpDigits.join("");
    if (otp.length !== 6) {
      setFlowError("Enter all six digits from the email.");
      return;
    }
    setOtpBusy(true);
    setFlowError("");
    try {
      const session = await verifyRegistrationEmailOtp(requestedEmail || form.email, otp);
      await onSubmit(event, session);
    } catch (verifyError) {
      setFlowError(verifyError.message || "The code could not be verified.");
    } finally {
      setOtpBusy(false);
    }
  }

  async function continueWithGoogle(credential) {
    const result = await onGoogleAuth(credential);
    if (!result.needsRole || !result.googleProfile) return;

    setGoogleProfile(result.googleProfile);
    setGoogleCredential(credential);
    setForm(current => ({
      ...current,
      name: result.googleProfile.name,
      email: result.googleProfile.email
    }));
  }

  function editDetails() {
    setOtpDigits(["", "", "", "", "", ""]);
    setFlowError("");
    setStep(3);
  }

  async function handleRegistration(event) {
    event.preventDefault();
    if (step === 3) await sendOtp(event);
    else if (step === 4) await verifyOtp(event);
  }

  function selectRole(role) {
    setForm(current => ({ ...initialForm, ...current, role }));
    setStep(2);
    setFlowError("");
  }

  const stepTitles = ["Choose account type", "Your details", "Contact details", "Verify email"];

  return (
    <main className="pp-auth-shell">
      <aside className="pp-auth-aside">
        <button className="pp-auth-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to PayPact</button>
        <div className="pp-auth-brand">
          <span className="pp-brand-mark"><ShieldCheck size={19} /></span>
          <span>paypact<span className="pp-brand-period">.</span></span>
        </div>
        <div className="pp-auth-pitch">
          <Badge><Sparkles size={13} /> A TRUSTED WORKSPACE FOR EVERY ROLE</Badge>
          <h1>Start with the<br /><span>right details.</span></h1>
          <p>{googleCredential ? "Your Google email is verified. Complete your role-specific profile to enter PayPact." : "Verify your email and set up a role-specific profile before you enter PayPact."}</p>
          <ul>
            <li><Check size={15} /> Private contact details</li>
            <li><Check size={15} /> Verified email address</li>
            <li><Check size={15} /> One shared project workspace</li>
          </ul>
        </div>
        <div className="pp-auth-illustration">
          <Suspense fallback={<Skeleton height={260} />}>
            <HeroScene />
          </Suspense>
        </div>
        <div className="pp-auth-aside-note"><ShieldCheck size={14} /> Contact details are not shown on public project listings.</div>
      </aside>

      <section className="pp-auth-content">
        <div className="pp-auth-mobile-brand">
          <span className="pp-brand-mark"><ShieldCheck size={19} /></span>
          <span>paypact<span className="pp-brand-period">.</span></span>
        </div>
        <form ref={formRef} className="pp-auth-card pp-registration-card" onSubmit={handleRegistration}>
          <Badge tone="neutral">CREATE YOUR ACCOUNT</Badge>
          <h2>{stepTitles[step - 1]}</h2>
          <p className="pp-auth-subtitle">Step {step} of {registrationStepCount} · {step === 4 ? "A code expires in five minutes." : step === 3 && googleCredential ? "Google verified your email; no separate OTP is needed." : "Your progress is saved as you move between steps."}</p>
          <div className="pp-registration-progress" role="progressbar" aria-label="Registration progress" aria-valuemin={1} aria-valuemax={registrationStepCount} aria-valuenow={step}>
            <motion.span animate={{ width: `${step / registrationStepCount * 100}%` }} transition={{ duration: reduceMotion ? 0 : .3 }} />
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              className="pp-registration-step"
              initial={{ opacity: 0, x: reduceMotion ? 0 : 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: reduceMotion ? 0 : -12 }}
              transition={{ duration: reduceMotion ? 0 : .18 }}
            >
              {step === 2 && (
                <GoogleSignInButton
                  dividerText="OR"
                  className="pp-registration-google"
                  onCredential={continueWithGoogle}
                />
              )}
              {step === 2 && googleProfile && (
                <p className="pp-registration-hint">Verified as {googleProfile.name} · {googleProfile.email}</p>
              )}

              {step === 1 && (
                <div className="pp-registration-roles">
                  <p className="pp-registration-prompt">How will you use PayPact?</p>
                  <button type="button" className="pp-registration-role" onClick={() => selectRole("CLIENT")}>
                    <span className="pp-registration-role-icon"><ShieldCheck size={21} /></span>
                    <span><strong>Register as Client</strong><small>Plan projects, find freelancers and review work.</small></span>
                    <ArrowRight size={17} />
                  </button>
                  <button type="button" className="pp-registration-role" onClick={() => selectRole("FREELANCER")}>
                    <span className="pp-registration-role-icon"><Sparkles size={21} /></span>
                    <span><strong>Register as Freelancer</strong><small>Showcase your skills and find project work.</small></span>
                    <ArrowRight size={17} />
                  </button>
                </div>
              )}

              {step === 2 && isClient && (
                <div className="pp-registration-fields">
                  <FormField id="reg-name" label="Full name" value={form.name} onChange={event => updateField("name", event.target.value)} autoComplete="name" minLength={2} maxLength={100} readOnly={Boolean(googleProfile?.name)} required />
                  <FormField id="reg-email" label={googleProfile ? "Verified Google email" : "Business email"} type="email" value={form.email} onChange={event => updateField("email", event.target.value)} autoComplete="email" maxLength={254} readOnly={Boolean(googleProfile?.email)} required />
                  <FormField id="reg-company" label="Company or organization name" value={form.companyName} onChange={event => updateField("companyName", event.target.value)} maxLength={160} required />
                  <FormField id="reg-business-type" label="Business type or industry" value={form.businessType} onChange={event => updateField("businessType", event.target.value)} maxLength={100} placeholder="e.g. Design studio, retail, technology" required />
                  <FormField id="reg-website" label="Company website (optional)" type="url" value={form.website} onChange={event => updateField("website", event.target.value)} placeholder="https://example.com" />
                  <FormField id="reg-company-description" label="Company description (optional)" value={form.companyDescription} onChange={event => updateField("companyDescription", event.target.value)} maxLength={2000} />
                </div>
              )}

              {step === 2 && !isClient && (
                <div className="pp-registration-fields">
                  <FormField id="reg-name" label="Full name" value={form.name} onChange={event => updateField("name", event.target.value)} autoComplete="name" minLength={2} maxLength={100} readOnly={Boolean(googleProfile?.name)} required />
                  <FormField id="reg-email" label={googleProfile ? "Verified Google email" : "Email address"} type="email" value={form.email} onChange={event => updateField("email", event.target.value)} autoComplete="email" maxLength={254} readOnly={Boolean(googleProfile?.email)} required />
                  <FormField id="reg-title" label="Professional title" value={form.professionalTitle} onChange={event => updateField("professionalTitle", event.target.value)} maxLength={120} placeholder="e.g. Frontend developer" required />
                  <div className="pp-field">
                    <span>Skills (select one or more)</span>
                    <div className="pp-skill-chips" role="group" aria-label="Skills">
                      {skillOptions.map(skill => {
                        const selected = form.skills.includes(skill);
                        return (
                          <button
                            key={skill}
                            type="button"
                            className={`pp-skill-chip${selected ? " is-selected" : ""}`}
                            aria-pressed={selected}
                            onClick={() => toggleSkill(skill)}
                          >
                            {selected && <Check size={12} />} {skill}
                          </button>
                        );
                      })}
                    </div>
                    <small>{form.skills.length ? `${form.skills.length} skill(s) selected.` : "Tap one or more skills above."}</small>
                  </div>
                  <label className="pp-field" htmlFor="reg-experience"><span>Experience level</span>
                    <select id="reg-experience" value={form.experienceLevel} onChange={event => updateField("experienceLevel", event.target.value)} required>
                      {["Beginner", "Intermediate", "Advanced", "Professional"].map(level => <option key={level}>{level}</option>)}
                    </select>
                  </label>
                  <FormField id="reg-portfolio" label="Portfolio website (optional)" type="url" value={form.portfolioUrl} onChange={event => updateField("portfolioUrl", event.target.value)} placeholder="https://example.com" />
                  <FormField id="reg-github" label="GitHub profile (optional)" type="url" value={form.githubUrl} onChange={event => updateField("githubUrl", event.target.value)} placeholder="https://github.com/username" />
                  <FormField id="reg-linkedin" label="LinkedIn profile (optional)" type="url" value={form.linkedinUrl} onChange={event => updateField("linkedinUrl", event.target.value)} placeholder="https://www.linkedin.com/in/username" />
                  <FormField id="reg-bio" label="Professional biography (optional)" value={form.biography} onChange={event => updateField("biography", event.target.value)} maxLength={2000} />
                </div>
              )}

              {step === 3 && (
                <div className="pp-registration-fields">
                  <div className="pp-registration-phone-row">
                    <label className="pp-field" htmlFor="reg-calling-code"><span>Country calling code</span>
                      <select id="reg-calling-code" value={form.callingCode} onChange={event => updateField("callingCode", event.target.value)}>
                        {callingCodes.map(([countryCode, country, code]) => <option key={`${countryCode}-${code}`} value={code}>{country} ({code})</option>)}
                      </select>
                    </label>
                    <FormField id="reg-phone" label="Mobile number (optional)" type="tel" value={form.phone} onChange={event => updateField("phone", event.target.value)} autoComplete="tel-national" inputMode="tel" placeholder="Without country code" minLength={7} maxLength={18} />
                  </div>
                  {isClient ? (
                    <FormField id="reg-address" label="Business address" value={form.businessAddress} onChange={event => updateField("businessAddress", event.target.value)} autoComplete="street-address" maxLength={300} required />
                  ) : (
                    <FormField id="reg-address" label="Current address" value={form.address} onChange={event => updateField("address", event.target.value)} autoComplete="street-address" maxLength={300} required />
                  )}
                  <div className="pp-registration-grid">
                    <FormField id="reg-city" label="City" value={form.city} onChange={event => updateField("city", event.target.value)} autoComplete="address-level2" maxLength={100} required />
                    <FormField id="reg-state" label="State / region" value={form.state} onChange={event => updateField("state", event.target.value)} autoComplete="address-level1" maxLength={100} required />
                  </div>
                  <FormField id="reg-country" label="Country" value={form.country} onChange={event => updateField("country", event.target.value)} autoComplete="country-name" maxLength={100} required />
                  <FormField id="reg-whatsapp" label="WhatsApp number (optional)" type="tel" value={form.whatsappNumber} onChange={event => updateField("whatsappNumber", event.target.value)} placeholder="Use the selected calling code" />
                  <div className="pp-privacy-note"><LockKeyhole size={15} /><span>{googleCredential ? "Google verified your email; no separate code will be sent. " : "Your email is used for account verification. "}Phone and WhatsApp numbers are optional contact details and are not included in public listings.</span></div>
                  {requestedEmail === form.email.trim().toLowerCase() && resendSeconds > 0 && (
                    <p className="pp-registration-hint">You can request an updated code in {resendSeconds} seconds.</p>
                  )}
                  <PasswordInput id="reg-password" label="Password" value={form.password} onChange={event => updateField("password", event.target.value)} autoComplete="new-password" minLength={8} required />
                  <PasswordInput id="reg-confirm-password" label="Confirm password" value={form.confirmPassword} onChange={event => updateField("confirmPassword", event.target.value)} autoComplete="new-password" minLength={8} required />
                  <p className="pp-registration-hint">Use at least 8 characters, including one letter and one number.</p>
                  <label className="pp-registration-consent">
                    <input type="checkbox" checked={form.consent} onChange={event => updateField("consent", event.target.checked)} required />
                    <span>I consent to PayPact processing my profile and contact details for account security and project collaboration. My contact details are not public by default.</span>
                  </label>
                </div>
              )}

              {step === 4 && (
                <div className="pp-registration-otp">
                  <p>A six-digit code was sent to <strong>{requestedEmail}</strong>. Enter it below. Codes expire in five minutes.</p>
                  <OtpInputs value={otpDigits} onChange={setOtpDigits} inputRefs={otpRefs} />
                  <button type="button" className="pp-auth-step-back" onClick={editDetails}><ChevronLeft size={14} /> Edit registration details</button>
                  <button type="button" className="pp-auth-resend" disabled={otpBusy || resendSeconds > 0} onClick={resendOtp}>
                    {resendSeconds > 0 ? `Resend code in ${resendSeconds}s` : "Resend verification code"}
                  </button>
                </div>
              )}

            </motion.div>
          </AnimatePresence>

          {(flowError || error) && <div className="pp-auth-error" role="alert">{flowError || error}</div>}

          {step > 1 && (
            <div className="pp-registration-actions">
              <Button type="button" variant="secondary" disabled={otpBusy || loading} onClick={() => {
                setFlowError("");
                if (step === 4) editDetails();
                else setStep(current => Math.max(1, current - 1));
              }}><ChevronLeft size={16} /> Back</Button>
              {step === 2 && <Button type="button" onClick={moveForward}>Contact details <ArrowRight size={16} /></Button>}
              {step === 3 && <Button type="submit" disabled={otpBusy || loading}>{otpBusy ? <><LoaderCircle size={16} className="pp-spinner" /> {googleCredential ? "Creating account…" : "Requesting…"}</> : googleCredential ? <>Create account <ArrowRight size={16} /></> : requestedEmail === form.email.trim().toLowerCase() && resendSeconds > 0 ? <>Enter existing verification code <ArrowRight size={16} /></> : <>Send email verification code <ArrowRight size={16} /></>}</Button>}
              {step === 4 && <Button type="submit" disabled={otpBusy || otpDigits.some(digit => !digit)}>{otpBusy || loading ? <><LoaderCircle size={16} className="pp-spinner" /> Verifying…</> : <>Verify email & create account <ArrowRight size={16} /></>}</Button>}
            </div>
          )}

          <div className="pp-auth-switch">
            <span>Already have an account?</span>
            <button type="button" onClick={onSwitch}>Sign in</button>
          </div>
          <p className="pp-auth-legal">{googleCredential ? "Google confirms your email; no separate OTP is required. " : "Email verification is required to complete registration. "}PayPact demo records are not real payments.</p>
        </form>
      </section>
    </main>
  );
}
