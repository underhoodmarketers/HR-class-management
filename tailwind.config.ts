import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Brand colours come from the school's settings via CSS variables
        // (set in app/layout.tsx, defaults in globals.css). "magenta" and
        // "blush" are historical names for the brand colour and its tint.
        magenta: {
          DEFAULT: "rgb(var(--brand) / <alpha-value>)",
          bright: "rgb(var(--brand-bright) / <alpha-value>)",
          deep: "rgb(var(--brand-deep) / <alpha-value>)",
        },
        saffron: "rgb(var(--accent) / <alpha-value>)",
        gold: "rgb(var(--accent-2) / <alpha-value>)",
        ink: "#1A0010",
        blush: "rgb(var(--brand-soft) / <alpha-value>)",
        cream: "#FFF8F3",
      },
      fontFamily: {
        sans: ["var(--font-poppins)", "system-ui", "sans-serif"],
        display: ["var(--font-fraunces)", "Georgia", "serif"],
      },
      boxShadow: {
        card: "0 1px 3px rgba(26,0,16,0.06), 0 8px 24px rgba(26,0,16,0.06)",
      },
      backgroundImage: {
        "brand-gradient":
          "linear-gradient(120deg, rgb(var(--accent)) 0%, rgb(var(--brand-bright)) 55%, rgb(var(--brand-deep)) 100%)",
      },
    },
  },
  plugins: [],
};

export default config;
