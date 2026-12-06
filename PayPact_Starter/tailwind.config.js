export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#0b1020",
        midnight: "#11182b",
        panel: "#171f35",
        violet: "#8b5cf6",
        electric: "#6478ff",
        cyan: "#45d6e8",
        mint: "#54e1c0",
        cloud: "#f5f7fb"
      },
      fontFamily: {
        sans: ["Plus Jakarta Sans", "sans-serif"],
        display: ["Plus Jakarta Sans", "sans-serif"]
      },
      boxShadow: {
        glow: "0 0 42px rgba(139, 92, 246, .22)",
        card: "0 20px 70px rgba(4, 9, 24, .26)"
      },
      backgroundImage: {
        "brand-gradient": "linear-gradient(115deg, #9d68ff 0%, #6478ff 55%, #45d6e8 100%)",
        "hero-glow": "radial-gradient(ellipse at 68% 28%, rgba(108, 92, 231, .23), transparent 55%)"
      },
      keyframes: {
        "soft-pulse": {
          "0%, 100%": { opacity: ".55" },
          "50%": { opacity: "1" }
        }
      },
      animation: {
        "soft-pulse": "soft-pulse 4s ease-in-out infinite"
      }
    }
  },
  plugins: []
};