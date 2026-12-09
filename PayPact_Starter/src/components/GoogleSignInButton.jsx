import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";

const googleClientId = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();
let warnedMissingGoogleClientId = false;

export default function GoogleSignInButton({ onCredential, dividerText, className = "" }) {
  const buttonRef = useRef(null);
  const credentialHandlerRef = useRef(onCredential);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  credentialHandlerRef.current = onCredential;

  useEffect(() => {
    if (!googleClientId) {
      if (!warnedMissingGoogleClientId) {
        console.warn("Google sign-in is hidden because VITE_GOOGLE_CLIENT_ID is not configured.");
        warnedMissingGoogleClientId = true;
      }
      return undefined;
    }

    let active = true;
    const renderGoogleButton = () => {
      const googleIdentity = window.google?.accounts?.id;
      if (!active || !buttonRef.current || !googleIdentity) return;
      googleIdentity.initialize({
        client_id: googleClientId,
        auto_select: false,
        ux_mode: "popup",
        context: "signin",
        callback: async response => {
          if (!response.credential) {
            setError("Google did not return an account credential. Please try again.");
            return;
          }
          setError("");
          setLoading(true);
          try {
            await credentialHandlerRef.current(response.credential);
          } catch (authError) {
            setError(authError.message || "Google sign-in failed.");
          } finally {
            setLoading(false);
          }
        }
      });
      buttonRef.current.replaceChildren();
      googleIdentity.renderButton(buttonRef.current, {
        theme: "outline",
        size: "large",
        shape: "rectangular",
        text: "continue_with",
        logo_alignment: "left",
        width: Math.max(220, Math.min(380, buttonRef.current.clientWidth || 380))
      });
    };

    const existing = document.querySelector('script[data-paypact-gis="true"]');
    const handleScriptError = () => {
      document.querySelector('script[data-paypact-gis="true"]')?.remove();
      if (active) setError("Google sign-in could not be loaded. Please use email and password.");
    };
    if (window.google?.accounts?.id) {
      renderGoogleButton();
    } else if (existing) {
      existing.addEventListener("load", renderGoogleButton, { once: true });
      existing.addEventListener("error", handleScriptError, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.dataset.paypactGis = "true";
      script.addEventListener("load", renderGoogleButton, { once: true });
      script.addEventListener("error", handleScriptError, { once: true });
      document.head.appendChild(script);
    }

    return () => {
      active = false;
      existing?.removeEventListener("load", renderGoogleButton);
      existing?.removeEventListener("error", handleScriptError);
      buttonRef.current?.replaceChildren();
    };
  }, []);

  if (!googleClientId) return null;

  return (
    <>
      <div className={`pp-auth-divider ${className ? `${className}-divider` : ""}`.trim()}>
        <span>{dividerText}</span>
      </div>
      <div className={`pp-google-login ${className}`.trim()}>
        <div ref={buttonRef} aria-label="Continue with Google" />
        {loading && <span><LoaderCircle size={15} className="pp-spinner" /> Connecting securely…</span>}
        {error && <span className="pp-google-auth-error" role="alert">{error}</span>}
      </div>
    </>
  );
}
