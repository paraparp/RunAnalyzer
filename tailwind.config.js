import headlessui from '@headlessui/tailwindcss';
import forms from '@tailwindcss/forms';
import plugin from 'tailwindcss/plugin.js';
import { BRAND, ACCENT, hexChannels } from './src/lib/brand.js';

// Variables CSS del color de la app, generadas desde la constante única (src/lib/brand.js).
const brandVars = plugin(({ addBase }) => {
    const scale = Object.fromEntries(Object.entries(BRAND).map(([k, v]) => [`--brand-${k}`, hexChannels(v)]));
    addBase({
        ':root': { ...scale, '--accent': hexChannels(ACCENT.light) },
        '.dark': { '--accent': hexChannels(ACCENT.dark) },
    });
});

/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
        "./node_modules/@tremor/**/*.{js,ts,jsx,tsx}",
    ],
    darkMode: 'class', // Fix hybrid dark mode issue
    theme: {
        transparent: "transparent",
        current: "currentColor",
        extend: {
            colors: {
                // Tokens semánticos del tema (ver src/index.css)
                bg: 'rgb(var(--bg) / <alpha-value>)',
                surface: 'rgb(var(--surface) / <alpha-value>)',
                line: 'rgb(var(--line) / <alpha-value>)',
                ink: 'rgb(var(--ink) / <alpha-value>)',
                accent: 'rgb(var(--accent) / <alpha-value>)',
                accent2: 'rgb(var(--accent-2) / <alpha-value>)',
                // Color de la app (src/lib/brand.js). `teal` es alias: las clases teal-* antiguas lo siguen.
                brand: BRAND,
                teal: BRAND,
                tremor: {
                    brand: {
                        faint: BRAND[50], // surface-container
                        muted: BRAND[100], // secondary-container
                        subtle: BRAND[400], // primary-container
                        DEFAULT: BRAND[700], // primary
                        emphasis: BRAND[800], // on-primary-container
                        inverted: "#ffffff", // surface-container-lowest
                    },
                    background: {
                        muted: "#fbfbfc", // background
                        subtle: "#f4f5f8", // surface-container-low
                        DEFAULT: "#ffffff", // surface-container-lowest
                        emphasis: "#62666d",
                    },
                    border: {
                        DEFAULT: "transparent", // remove borders to match UI
                    },
                    ring: {
                        DEFAULT: BRAND[400], // primary-container
                    },
                    content: {
                        subtle: "#8a8f98", // inverse-on-surface
                        DEFAULT: "#62666d",
                        emphasis: "#1b1c1f", // on-surface
                        strong: "#0b0c0e", // inverse-surface
                        inverted: "#ffffff", // surface-container-lowest
                    },
                },
                "dark-tremor": {
                    brand: {
                        faint: `rgb(${hexChannels(BRAND[600])} / 0.08)`,
                        muted: `rgb(${hexChannels(BRAND[600])} / 0.18)`,
                        subtle: BRAND[500],
                        DEFAULT: BRAND[300],
                        emphasis: BRAND[200],
                        inverted: "#08090a",
                    },
                    background: {
                        muted: "#08090a",
                        subtle: "#18191a",
                        DEFAULT: "#0f1011",
                        emphasis: "rgba(255,255,255,0.75)",
                    },
                    border: {
                        DEFAULT: "#23252a",
                    },
                    ring: {
                        DEFAULT: "#23252a",
                    },
                    content: {
                        subtle: "rgba(255,255,255,0.4)",
                        DEFAULT: "rgba(255,255,255,0.55)",
                        emphasis: "#ffffff",
                        strong: "#ffffff",
                        inverted: "#08090a",
                    },
                },
            },
            boxShadow: {
                "tremor-input": "0 1px 2px 0 rgb(0 0 0 / 0.05)",
                "tremor-card": "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
                "tremor-dropdown": "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -1px rgb(0 0 0 / 0.06)",
                "dark-tremor-input": "0 1px 2px 0 rgb(0 0 0 / 0.05)",
                "dark-tremor-card": "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
                "dark-tremor-dropdown": "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -1px rgb(0 0 0 / 0.06)",
            },
            borderRadius: {
                // Radio global: se controla con --radius en src/index.css
                "tremor-small": "var(--radius)",
                "tremor-default": "var(--radius)",
                "tremor-full": "9999px",
                "DEFAULT": "var(--radius)",
                "sm": "var(--radius)",
                "md": "var(--radius)",
                "lg": "var(--radius)",
                "xl": "var(--radius)",
                "2xl": "var(--radius)",
                "3xl": "var(--radius)",
                "full": "0.75rem",
            },
            fontFamily: {
                "headline": ["Inter", "ui-sans-serif", "system-ui"],
                "body": ["Inter", "ui-sans-serif", "system-ui"],
                "label": ["Inter", "ui-sans-serif", "system-ui"],
            },
            fontSize: {
                // Etiqueta en mayúsculas (cabeceras de dato, chips, encabezados de tabla):
                // 11px es el suelo legible para versales; en minúscula el mínimo es text-xs.
                "label": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.02em" }],
                "tremor-label": ["0.75rem", { lineHeight: "1rem" }],
                "tremor-default": ["0.875rem", { lineHeight: "1.25rem" }],
                "tremor-title": ["1.125rem", { lineHeight: "1.75rem" }],
                "tremor-metric": ["1.875rem", { lineHeight: "2.25rem" }],
            },
        },
    },
    safelist: [
        {
            pattern:
                /^(bg-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950))$/,
            variants: ["hover", "ui-selected"],
        },
        {
            pattern:
                /^(text-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950))$/,
            variants: ["hover", "ui-selected"],
        },
        {
            pattern:
                /^(border-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950))$/,
            variants: ["hover", "ui-selected"],
        },
        {
            pattern:
                /^(ring-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950))$/,
        },
        {
            pattern:
                /^(stroke-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950))$/,
        },
        {
            pattern:
                /^(fill-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950))$/,
        },
    ],
    plugins: [headlessui, forms, brandVars],
};
