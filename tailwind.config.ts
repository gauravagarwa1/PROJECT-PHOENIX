import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        phoenix: {
          50: "#F6F4FF",
          100: "#EDE9FE",
          200: "#DDD6FE",
          300: "#C4B5FD",
          400: "#A78BFA",
          500: "#7C3AED",
          600: "#6D28D9",
          700: "#5B21B6",
          800: "#4338CA",
          900: "#312E81",
          950: "#1E1B4B",
        },
        navy: {
          DEFAULT: "#0F172A",
          800: "#1E293B",
          700: "#334155",
          600: "#475569",
          500: "#64748B",
        },
        lavender: {
          50: "#FAF9FF",
          100: "#F4F1FF",
          200: "#EAE4FF",
        },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "system-ui", "-apple-system", "sans-serif"],
        display: ["Plus Jakarta Sans", "Inter", "Segoe UI", "system-ui", "sans-serif"],
      },
      boxShadow: {
        card: "0 1px 3px rgba(15, 23, 42, 0.04), 0 8px 24px -4px rgba(79, 70, 229, 0.06)",
        "card-hover": "0 4px 12px rgba(15, 23, 42, 0.06), 0 16px 32px -6px rgba(109, 40, 217, 0.14)",
        glass: "0 8px 32px rgba(49, 46, 129, 0.08)",
      },
      backgroundImage: {
        "phoenix-gradient": "linear-gradient(135deg, #4338CA 0%, #6D28D9 50%, #7C3AED 100%)",
        "phoenix-soft": "linear-gradient(135deg, #FAF9FF 0%, #F3EFFE 50%, #EEF2FF 100%)",
      },
    },
  },
  plugins: [],
};

export default config;
