import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Log365 · 나의 다이어리",
  description: "일정과 일과, 월간·연간 목표를 담는 개인 다이어리",
  applicationName: "Log365",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Log365" },
  icons: {
    icon: [
      { url: "/icons/log365-tab-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/log365-tab.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icons/log365-app-180.png", sizes: "180x180" }],
  },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
