import { useReducedMotion } from "framer-motion";

const noMotion = { duration: 0 };

export const fadeUp = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: { duration: .42, ease: [.22, 1, .36, 1] } }
};

export const fadeIn = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: .3 } }
};

export const stagger = {
  hidden: {},
  visible: { transition: { staggerChildren: .08 } }
};

export const scaleIn = {
  hidden: { opacity: 0, scale: .98 },
  visible: { opacity: 1, scale: 1, transition: { duration: .34, ease: "easeOut" } }
};

export const pageTransition = {
  initial: { opacity: 0, y: 7 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -5 },
  transition: { duration: .28, ease: "easeOut" }
};

export function useReducedMotionSafe() {
  return Boolean(useReducedMotion());
}

export function motionTransition(reduceMotion, transition) {
  return reduceMotion ? noMotion : transition;
}
