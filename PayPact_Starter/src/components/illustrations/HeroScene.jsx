import { motion, useReducedMotion } from "framer-motion";

export default function HeroScene() {
  const reduceMotion = useReducedMotion();
  const floatTransition = reduceMotion
    ? undefined
    : { duration: 5, repeat: Infinity, ease: "easeInOut", repeatType: "reverse" };

  return (
    <svg className="hero-scene" viewBox="0 0 640 440" role="img" aria-labelledby="hero-scene-title hero-scene-description">
      <title id="hero-scene-title">A client and freelancer reviewing project phases</title>
      <desc id="hero-scene-description">Three collaborators work around a shared project board with phase progress and review status.</desc>
      <defs>
        <linearGradient id="scene-screen" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#253456" />
          <stop offset="1" stopColor="#18233b" />
        </linearGradient>
        <linearGradient id="scene-accent" x1="0" x2="1">
          <stop offset="0" stopColor="#9d68ff" />
          <stop offset="1" stopColor="#45d6e8" />
        </linearGradient>
      </defs>
      <ellipse cx="320" cy="374" rx="240" ry="28" fill="#060a16" opacity=".58" />
      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={floatTransition ? { y: [0, -5] } : undefined}
        transition={floatTransition}
      >
        <rect x="177" y="78" width="286" height="203" rx="18" fill="#111a2d" stroke="#7181ab" strokeOpacity=".36" />
        <rect x="190" y="91" width="260" height="177" rx="10" fill="url(#scene-screen)" />
        <rect x="208" y="109" width="90" height="9" rx="4.5" fill="#eef0ff" opacity=".85" />
        <rect x="208" y="128" width="61" height="5" rx="2.5" fill="#9da8c4" opacity=".72" />
        <rect x="208" y="152" width="220" height="39" rx="9" fill="#111a2d" stroke="#a8b7df" strokeOpacity=".12" />
        <circle cx="226" cy="171" r="8" fill="#54e1c0" opacity=".9" />
        <path d="m222 171 3 3 5-6" fill="none" stroke="#0b1020" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="243" y="164" width="90" height="5" rx="2.5" fill="#eef0ff" opacity=".85" />
        <rect x="243" y="174" width="57" height="4" rx="2" fill="#9da8c4" opacity=".65" />
        <rect x="208" y="201" width="220" height="48" rx="9" fill="#111a2d" stroke="#a8b7df" strokeOpacity=".12" />
        <rect x="221" y="213" width="32" height="23" rx="6" fill="#9d68ff" opacity=".18" />
        <path d="M229 229v-5l4-4 4 3 5-7" fill="none" stroke="#bb9aff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="263" y="215" width="84" height="5" rx="2.5" fill="#eef0ff" opacity=".8" />
        <rect x="263" y="225" width="49" height="4" rx="2" fill="#9da8c4" opacity=".62" />
        <rect x="354" y="215" width="57" height="22" rx="11" fill="#54e1c0" opacity=".13" />
        <path d="M260 281h120l21 28H239z" fill="#6a789a" opacity=".55" />
        <path d="M238 309h164" stroke="#b6c3e6" strokeOpacity=".3" strokeWidth="3" strokeLinecap="round" />
      </motion.g>

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={floatTransition ? { y: [0, 3] } : undefined}
        transition={floatTransition ? { ...floatTransition, duration: 4.2, delay: .4 } : undefined}
      >
        <circle cx="108" cy="177" r="26" fill="#f3bd9e" />
        <path d="M83 175c2-29 44-39 53-7-12-8-23-9-33-4-4 7-10 11-20 11z" fill="#32254a" />
        <path d="M71 313c2-50 13-84 37-84 25 0 42 27 48 84z" fill="#7764d8" />
        <path d="M96 247c-20 7-30 30-28 55l-11 20c-4 7 3 14 10 10l21-20 8-39" fill="#f3bd9e" />
        <path d="M121 257c15 12 23 25 30 44" fill="none" stroke="#f3bd9e" strokeWidth="11" strokeLinecap="round" />
        <path d="m144 298 21-7" stroke="#f3bd9e" strokeWidth="8" strokeLinecap="round" />
      </motion.g>

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={floatTransition ? { y: [0, -3] } : undefined}
        transition={floatTransition ? { ...floatTransition, duration: 4.6, delay: .7 } : undefined}
      >
        <circle cx="523" cy="190" r="26" fill="#d99d7e" />
        <path d="M497 186c3-29 48-40 57-5-11-7-23-9-34-4-6 7-13 10-23 9z" fill="#1e2639" />
        <path d="M480 313c3-52 16-82 43-82 26 0 42 28 48 82z" fill="#2c9c9b" />
        <path d="M495 249c-14 12-20 27-24 47" fill="none" stroke="#d99d7e" strokeWidth="11" strokeLinecap="round" />
        <path d="M537 250c18 10 27 28 31 48l18 13c7 5 2 14-6 13l-26-8-18-32" fill="#d99d7e" />
        <path d="m564 295 14-12" stroke="#d99d7e" strokeWidth="8" strokeLinecap="round" />
      </motion.g>

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={floatTransition ? { y: [0, -4] } : undefined}
        transition={floatTransition ? { ...floatTransition, duration: 4.4, delay: 1.1 } : undefined}
      >
        <circle cx="318" cy="327" r="22" fill="#e1a781" />
        <path d="M296 325c3-24 40-32 48-3-10-6-18-7-27-3-6 5-12 7-21 6z" fill="#30223d" />
        <path d="M283 381c2-33 10-49 35-49 25 0 36 17 38 49z" fill="#4a8fcb" />
        <path d="M295 360v16M307 357v20" stroke="#e1a781" strokeWidth="7" strokeLinecap="round" />
        <path d="M326 358v17M338 361v15" stroke="#e1a781" strokeWidth="7" strokeLinecap="round" />
      </motion.g>

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={floatTransition ? { y: [0, -6] } : undefined}
        transition={floatTransition ? { ...floatTransition, duration: 3.8, delay: .6 } : undefined}
      >
        <rect x="440" y="48" width="147" height="49" rx="14" fill="#202c47" stroke="#a8b7df" strokeOpacity=".17" />
        <circle cx="461" cy="72" r="10" fill="#54e1c0" opacity=".18" />
        <path d="m457 72 3 3 5-6" fill="none" stroke="#70efd0" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="479" y="64" width="91" height="6" rx="3" fill="#eef0ff" opacity=".85" />
        <rect x="479" y="75" width="62" height="4" rx="2" fill="#9da8c4" opacity=".75" />
      </motion.g>

      <motion.g
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={floatTransition ? { y: [0, 4] } : undefined}
        transition={floatTransition ? { ...floatTransition, duration: 4.8, delay: .2 } : undefined}
      >
        <rect x="49" y="82" width="106" height="42" rx="13" fill="#202c47" stroke="#a8b7df" strokeOpacity=".17" />
        <circle cx="67" cy="103" r="6" fill="url(#scene-accent)" />
        <rect x="81" y="95" width="60" height="5" rx="2.5" fill="#eef0ff" opacity=".85" />
        <rect x="81" y="105" width="40" height="4" rx="2" fill="#9da8c4" opacity=".7" />
      </motion.g>
    </svg>
  );
}
