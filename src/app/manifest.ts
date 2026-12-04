import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "EsteticaModulos",
    short_name: "EsteticaMod",
    description:
      "Plataforma SaaS multi-tenant y modular para centros de estética.",
    start_url: "/",
    display: "standalone",
    background_color: "#faf9f7",
    theme_color: "#1f5f5b",
    lang: "es-AR",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
