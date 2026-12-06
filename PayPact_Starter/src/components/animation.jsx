import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { fadeUp, pageTransition, stagger, useReducedMotionSafe } from "../lib/motion";

export function Reveal({ children, className = "", delay = 0, ...props }) {
  const reduceMotion = useReducedMotionSafe();
  return (
    <motion.div
      className={className}
      initial={reduceMotion ? false : { opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: .16 }}
      variants={fadeUp}
      transition={{ duration: reduceMotion ? 0 : .48, delay: reduceMotion ? 0 : delay, ease: [.22, 1, .36, 1] }}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGroup({ children, className = "", ...props }) {
  const reduceMotion = useReducedMotionSafe();
  return (
    <motion.div
      className={className}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: .12 }}
      variants={reduceMotion ? { hidden: {}, visible: {} } : stagger}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, className = "", ...props }) {
  const reduceMotion = useReducedMotionSafe();
  return (
    <motion.div
      className={className}
      variants={{
        hidden: { opacity: reduceMotion ? 1 : 0, y: reduceMotion ? 0 : 14 },
        visible: { opacity: 1, y: 0, transition: { duration: reduceMotion ? 0 : .42 } }
      }}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export function PageTransition({ children, className = "" }) {
  const reduceMotion = useReducedMotionSafe();
  return (
    <motion.div
      className={className}
      initial={reduceMotion ? false : pageTransition.initial}
      animate={pageTransition.animate}
      exit={reduceMotion ? undefined : pageTransition.exit}
      transition={reduceMotion ? { duration: 0 } : pageTransition.transition}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedCounter({ value, format = number => Math.round(number).toLocaleString(), duration = 750 }) {
  const reduceMotion = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(reduceMotion ? value : 0);
  const currentValue = useRef(Number(value) || 0);

  useEffect(() => {
    const target = Number(value) || 0;
    if (reduceMotion || typeof window.requestAnimationFrame !== "function") {
      currentValue.current = target;
      setDisplayValue(target);
      return undefined;
    }

    const startValue = currentValue.current;
    const startTime = performance.now();
    let frame = 0;
    const tick = now => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = startValue + (target - startValue) * eased;
      currentValue.current = next;
      setDisplayValue(next);
      if (progress < 1) frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [value, duration, reduceMotion]);

  return <>{format(displayValue)}</>;
}
