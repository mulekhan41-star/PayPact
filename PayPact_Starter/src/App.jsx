import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ShieldCheck } from "lucide-react";
import { getCurrentUser, googleSignIn, loginUser, logoutUser } from "./api";
import { PageTransition } from "./components/animation";
import { useToast } from "./components/ui";

const AuthPage = lazy(() => import("./AuthPage"));
const Dashboard = lazy(() => import("./Dashboard"));
const LandingPage = lazy(() => import("./LandingPage"));
const ForgotPasswordPage = lazy(() => import("./ForgotPasswordPage"));

export default function App() {
  const notify = useToast();
  const [screen, setScreen] = useState(() => {
    if (window.location.pathname === "/forgot-password") return "forgot-password";
    return localStorage.getItem("paypact_token") ? "dashboard" : "home";
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("paypact_user"));
    } catch {
      return null;
    }
  });
  const [googleRegistration, setGoogleRegistration] = useState(null);
  const [needsVerificationEmail, setNeedsVerificationEmail] = useState("");
  const [authChecking, setAuthChecking] = useState(() => Boolean(localStorage.getItem("paypact_token")));

  useEffect(() => {
    if (!localStorage.getItem("paypact_token")) return;
    getCurrentUser()
      .then(({ user: currentUser }) => {
        setUser(currentUser);
        localStorage.setItem("paypact_user", JSON.stringify(currentUser));
      })
      .catch(() => {
        logoutUser();
        setUser(null);
        setScreen("home");
      })
      .finally(() => setAuthChecking(false));
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setScreen(window.location.pathname === "/forgot-password" ? "forgot-password" : localStorage.getItem("paypact_token") ? "dashboard" : "home");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  function openAuth(type, initialRegistration = null) {
    if (window.location.pathname === "/forgot-password") window.history.pushState({}, "", "/");
    setGoogleRegistration(initialRegistration);
    setNeedsVerificationEmail("");
    setScreen(type);
    setError("");
  }

  function openForgotPassword() {
    window.history.pushState({}, "", "/forgot-password");
    setScreen("forgot-password");
    setError("");
  }

  async function handleAuth(event, registrationData) {
    event.preventDefault();
    setError("");
    setNeedsVerificationEmail("");
    setLoading(true);
    try {
      const result = screen === "register"
        ? registrationData
        : await loginUser({ email, password });
      setUser(result.user);
      setScreen("dashboard");
      setPassword("");
      notify(screen === "register" ? "Your PayPact account is ready." : "Welcome back to your workspace.");
    } catch (authError) {
      const message = authError.message || "Authentication failed.";
      if (authError.status === 403 && authError.data?.needsVerification) {
        setNeedsVerificationEmail(authError.data.email || email.trim().toLowerCase());
      }
      setError(message);
      notify(message, "error");
    } finally {
      setLoading(false);
    }
  }

  const handleGoogleAuth = useCallback(async (credential, selectedRole) => {
    try {
      const result = await googleSignIn(credential, selectedRole);
      if (result.needsRole) return result;
      setUser(result.user);
      setScreen("dashboard");
      notify("Welcome back to your workspace.");
      return result;
    } catch (authError) {
      notify(authError.message || "Google sign-in failed.", "error");
      throw authError;
    }
  }, [notify]);

  function handleLogout() {
    logoutUser();
    setUser(null);
    setScreen("home");
  }

  function handleUserUpdated(updatedUser) {
    setUser(updatedUser);
    localStorage.setItem("paypact_user", JSON.stringify(updatedUser));
  }

  return (
    <Suspense fallback={<div className="pp-app-loading"><ShieldCheck /> Loading PayPact…</div>}>
      <AnimatePresence mode="wait" initial={false}>
        {authChecking ? (
          <PageTransition className="authLoading" key="auth-check">
            <ShieldCheck /> Loading your secure workspace…
          </PageTransition>
        ) : screen === "login" || screen === "register" ? (
          <PageTransition key={screen}>
            <AuthPage
              screen={screen}
              email={email}
              setEmail={setEmail}
              password={password}
              setPassword={setPassword}
              error={error}
              loading={loading}
              onSubmit={handleAuth}
              onSessionVerified={session => {
                setUser(session.user);
                setNeedsVerificationEmail("");
                setPassword("");
                setScreen("dashboard");
                notify("Email verified. Welcome to your workspace.");
              }}
              needsVerificationEmail={needsVerificationEmail}
              onGoogleAuth={handleGoogleAuth}
              onGoogleRegister={(role, googleProfile, googleCredential) => openAuth("register", { ...googleProfile, role, googleCredential })}
              onForgotPassword={openForgotPassword}
              onBack={() => setScreen("home")}
              onSwitch={() => openAuth(screen === "register" ? "login" : "register")}
              initialRegistration={googleRegistration}
            />
          </PageTransition>
        ) : screen === "dashboard" && user ? (
          <PageTransition key="dashboard">
            <Dashboard user={user} onLogout={handleLogout} onUserUpdated={handleUserUpdated} />
          </PageTransition>
        ) : screen === "forgot-password" ? (
          <PageTransition key="forgot-password">
            <ForgotPasswordPage onBack={() => openAuth("login")} />
          </PageTransition>
        ) : (
          <PageTransition key="home">
            <LandingPage onOpenAuth={openAuth} />
          </PageTransition>
        )}
      </AnimatePresence>
    </Suspense>
  );
}
