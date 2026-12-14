import type { MetadataRoute } from "next";

// Add to Home Screen: opens full-screen like an app on the lot.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Rig List",
    short_name: "Rig List",
    description: "Shop for a fifth wheel together.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f1f4f6",
    theme_color: "#1a5d75",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
