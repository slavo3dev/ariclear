import type { Metadata } from "next";
import "./globals.css";
import { PreorderProvider, AuthProvider, AriAssistantProvider, AriPanel } from "@ariclear/components";
import { Toaster } from "react-hot-toast";
import { GoogleAnalytics } from "@next/third-parties/google";
import { analyticsId, localOptOutScript } from "@/lib/analyticsConfig";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
  jsonLdScript,
  siteJsonLd,
} from "@/lib/site";


export const metadata: Metadata = {
  // Makes relative URLs (canonical, og:image) absolute.
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  // Pages inherit these; app/opengraph-image.tsx and app/twitter-image.tsx
  // supply the image for every page.
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "en_US",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
  icons: {
    icon: "/branding/arilogofavicon.png",
    shortcut: "/branding/arilogofavicon.png",
    apple: "/branding/arilogofavicon.png",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Production only: never in development, Vercel previews or on localhost
  // (lib/analyticsConfig).
  const gaId = analyticsId({
    gaId: process.env.NEXT_PUBLIC_GA_ID,
    nodeEnv: process.env.NODE_ENV,
    vercelEnv: process.env.VERCEL_ENV,
  });

  return (
    <html lang="en">
      <body className="bg-cream-50 text-choco-900 antialiased">
        <script
          type="application/ld+json"
          // Built from the plan constants in lib/entitlements; no user input.
          dangerouslySetInnerHTML={{ __html: jsonLdScript(siteJsonLd()) }}
        />
        <AuthProvider>
          <PreorderProvider>
            <Toaster
              position="top-center"
              toastOptions={{
                style: {
                  background: "#3f2f21",
                  color: "#fdf8f4",
                  borderRadius: "999px",
                  fontSize: "12px",
                  padding: "8px 14px",
                },
              }}
            />
            {/* Global contextual Ari Assistant: signed-in app pages only
                (app/components/agent/AriPanel.tsx). */}
            <AriAssistantProvider>
              {children}
              <AriPanel />
            </AriAssistantProvider>
          </PreorderProvider>
        </AuthProvider>
        {gaId ? (
          <>
            {/* Runs before GA: opts out on a local host. Fixed text, validated id. */}
            <script dangerouslySetInnerHTML={{ __html: localOptOutScript(gaId) }} />
            {/* NEXT_PUBLIC_GA_DEBUG=1 sends events to GA's DebugView (testing only). */}
            <GoogleAnalytics gaId={gaId} debugMode={process.env.NEXT_PUBLIC_GA_DEBUG === "1"} />
          </>
        ) : null}
      </body>
    </html>
  );
}
