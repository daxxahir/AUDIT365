import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        // Cypraon Primary Ocean Blue mapped to `indigo` across all stages
        indigo: {
          50: "#e6f2fa",
          100: "#cfe5f4",
          200: "#b6cce0",
          300: "#7cb3d6",
          400: "#2d8ac4",
          500: "#145785",
          600: "#145785",
          700: "#0e3f62",
          800: "#0f3654",
          900: "#0f2c42",
          950: "#091d2e",
        },
        // Cypraon Cool Ice / Navy Ink mapped to `slate` across all stages
        slate: {
          50: "#f7fafc",
          100: "#eef4f9",
          200: "#dce7f0",
          300: "#b6cce0",
          400: "#6e8ba0",
          500: "#456171",
          600: "#2e4b61",
          700: "#1b3b54",
          800: "#132d42",
          900: "#0f2537",
          950: "#091826",
        },
        cypraon: {
          bg: "#f7fafc",
          surface: "#ffffff",
          soft: "#f6f9fc",
          subtle: "#eef4f9",
          tint: "#e6f2fa",
          ink: "#0f2c42",
          muted: "#456171",
          border: "#dce7f0",
          primary: "#145785",
          hover: "#0e3f62",
          teal: "#117a8b",
        },
      },
    },
  },
  plugins: [],
};

export default config;
