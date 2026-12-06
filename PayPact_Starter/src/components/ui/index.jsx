import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Eye, EyeOff, Menu, ShieldCheck, X } from "lucide-react";

const ToastContext = createContext(null);
ToastContext.displayName = "PayPactToastContext";

export function Button({ variant = "primary", className = "", children, ...props }) {
  return (
    <button className={`pp-button pp-button-${variant} ${className}`.trim()} {...props}>
      {children}
    </button>
  );
}

export function Card({ className = "", children, ...props }) {
  return <section className={`pp-card ${className}`.trim()} {...props}>{children}</section>;
}

export function GlassCard({ className = "", children, ...props }) {
  return <section className={`pp-glass-card ${className}`.trim()} {...props}>{children}</section>;
}

export function Badge({ tone = "neutral", className = "", children, ...props }) {
  return <span className={`pp-badge pp-badge-${tone} ${className}`.trim()} {...props}>{children}</span>;
}

export function ProgressBar({ value = 0, label, className = "" }) {
  const progress = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className={className}>
      {label && <span className="sr-only">{label}: {Math.round(progress)}%</span>}
      <div className="pp-progress" role="progressbar" aria-label={label || "Progress"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
        <span style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

export function Skeleton({ width = "100%", height = 16, className = "" }) {
  return <div aria-hidden="true" className={`pp-skeleton ${className}`.trim()} style={{ width, height }} />;
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="pp-empty-state">
      {Icon && <Icon aria-hidden="true" size={28} />}
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function Tabs({ items, value, onChange, label = "Sections" }) {
  const indicatorId = useId();
  const reduceMotion = useReducedMotion();
  const tabRefs = useRef([]);
  return (
    <div className="pp-tabs" role="tablist" aria-label={label}>
      {items.map((item, index) => (
        <button
          key={item.value}
          ref={element => { tabRefs.current[index] = element; }}
          id={`${indicatorId}-tab-${index}`}
          role="tab"
          type="button"
          aria-selected={value === item.value}
          tabIndex={value === item.value ? 0 : -1}
          onClick={() => onChange(item.value)}
          onKeyDown={event => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            event.preventDefault();
            const direction = event.key === "ArrowRight" ? 1 : -1;
            const nextIndex = (index + direction + items.length) % items.length;
            onChange(items[nextIndex].value);
            tabRefs.current[nextIndex]?.focus();
          }}
        >
          {value === item.value && <motion.span className="pp-tabs-indicator" layoutId={reduceMotion ? undefined : indicatorId} transition={reduceMotion ? { duration: 0 } : { duration: .18 }} />}
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, labelledBy = "pp-modal-title" }) {
  const reduceMotion = useReducedMotion();
  const modalRef = useRef(null);
  const returnFocusRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    returnFocusRef.current = document.activeElement;
    const handleKeyDown = event => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab") return;
      const focusable = modalRef.current?.querySelectorAll("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])");
      if (!focusable?.length) {
        event.preventDefault();
        modalRef.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    modalRef.current?.querySelector("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")?.focus();
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (returnFocusRef.current instanceof HTMLElement && returnFocusRef.current.isConnected) returnFocusRef.current.focus();
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="pp-modal-backdrop"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduceMotion ? undefined : { opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : .18 }}
          onMouseDown={event => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.section
            className="pp-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            ref={modalRef}
            tabIndex={-1}
            initial={reduceMotion ? false : { opacity: 0, y: 18, scale: .98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: 12, scale: .98 }}
            transition={{ duration: reduceMotion ? 0 : .2 }}
          >
            <header className="pp-modal-header">
              <h2 id={labelledBy}>{title}</h2>
              <button type="button" className="pp-icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button>
            </header>
            {children}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Set());
  const reduceMotion = useReducedMotion();

  useEffect(() => () => {
    timers.current.forEach(timer => window.clearTimeout(timer));
    timers.current.clear();
  }, []);

  const dismiss = id => setToasts(current => current.filter(toast => toast.id !== id));
  const notify = (message, tone = "success") => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts(current => [...current, { id, message, tone }]);
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      dismiss(id);
    }, 4200);
    timers.current.add(timer);
  };

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="pp-toast-region" aria-live="polite" aria-atomic="false">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div
              key={toast.id}
              className={`pp-toast pp-toast-${toast.tone}`}
              role={toast.tone === "error" ? "alert" : "status"}
              initial={reduceMotion ? false : { opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, x: 16 }}
              transition={{ duration: reduceMotion ? 0 : .2 }}
            >
              <span>{toast.message}</span>
              <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(toast.id)}><X size={15} /></button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error("useToast must be used inside ToastProvider.");
  return notify;
}

export function PasswordInput({ id = "password", label = "Password", value, onChange, required, minLength, autoComplete = "current-password" }) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="pp-field" htmlFor={id}>
      <span>{label}</span>
      <span className="pp-password-wrap">
        <input id={id} type={visible ? "text" : "password"} value={value} onChange={onChange} required={required} minLength={minLength} autoComplete={autoComplete} />
        <button type="button" aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} onClick={() => setVisible(current => !current)}>
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </span>
    </label>
  );
}

export function FormField({ id, label, error, hint, className = "", children, ...props }) {
  return (
    <label className={`pp-field ${className}`.trim()} htmlFor={id}>
      <span>{label}</span>
      {children || <input id={id} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} {...props} />}
      {hint && !error && <small id={`${id}-hint`}>{hint}</small>}
      {error && <small id={`${id}-error`} className="pp-field-error">{error}</small>}
    </label>
  );
}

export function Navbar({ links = [], actions, brandHref = "#home", label = "Main navigation" }) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <header className="pp-navbar">
      <a className="pp-brand" href={brandHref} aria-label="PayPact home">
        <span className="pp-brand-mark"><ShieldCheck size={19} strokeWidth={2.2} /></span>
        <span>paypact<span className="pp-brand-period">.</span></span>
      </a>
      <button className="pp-menu-toggle" type="button" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} onClick={() => setMenuOpen(current => !current)}>
        {menuOpen ? <X size={20} /> : <Menu size={20} />}
      </button>
      <nav className={`pp-nav-links${menuOpen ? " is-open" : ""}`} aria-label={label}>
        {links.map(link => <a key={link.href} href={link.href} onClick={() => setMenuOpen(false)}>{link.label}</a>)}
      </nav>
      <div className="pp-nav-actions">{actions}</div>
    </header>
  );
}

export function Footer({ links = [], copyright = "© 2026 PayPact · Mini-project prototype", description = "Designed for clearer freelance collaboration." }) {
  return (
    <footer className="pp-footer">
      <a className="pp-brand" href="#home" aria-label="PayPact home">
        <span className="pp-brand-mark"><ShieldCheck size={19} /></span>
        <span>paypact<span className="pp-brand-period">.</span></span>
      </a>
      <p>{copyright}</p>
      <nav aria-label="Footer navigation">
        {links.map(link => <a key={link.href} href={link.href}>{link.label}</a>)}
      </nav>
      <small className="sr-only">{description}</small>
    </footer>
  );
}

export { AnimatedCounter, Reveal as SectionReveal } from "../animation";
