import type { Metadata, Viewport } from "next";
import "./globals.css";
import { UnsavedBanner } from "./_ui/saves";
import { ServiceWorker } from "./_ui/service-worker";

export const metadata: Metadata = {
  title: "Rig List",
  description: "Shop for a fifth wheel together.",
  // Opened from the home screen, it runs full-screen like an app.
  appleWebApp: { capable: true, title: "Rig List", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover", // lets content use safe-area insets (notch, home indicator)
  interactiveWidget: "resizes-content", // Android: the keyboard shrinks the layout instead of covering inputs
  colorScheme: "light dark",
  themeColor: [
    // Match the page background (--sunken in globals.css).
    { media: "(prefers-color-scheme: light)", color: "#f1f4f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0e161c" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        {children}
        <UnsavedBanner />
        <ServiceWorker />
      </body>
    </html>
  );
}
